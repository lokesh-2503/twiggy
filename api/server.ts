import cors from "cors";
import "dotenv/config";
import crypto from "node:crypto";
import express from "express";
import jwt from "jsonwebtoken";
import pg from "pg";
import { z } from "zod";
import {
  Diet,
  HIGH_VALUE_THRESHOLD_INR,
  checkAllergensSafe,
  checkDietAllowed,
  sanitizeUntrustedText,
} from "./lib/guardrails.js";
import { calculateEtaMinutes, calculateOrderTotals } from "./lib/pricing.js";

const app = express();
app.use(cors());
app.use(express.json());

const JWT_SECRET = process.env.JWT_SECRET || "dev-secret-change-in-prod";
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

const hashPassword = (pw: string) =>
  crypto.createHash("sha256").update(pw).digest("hex");

// Health check
app.get("/health", (_req, res) => res.json({ ok: true }));

// ---------- Required Eval Token Contract ----------
const evalTokenSchema = z.object({
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
  allergens: z.array(z.string()).default([]),
  city: z.string().default("Hyderabad"),
  budget: z.number().int().positive().default(500),
});

app.post("/api/eval/token", async (req, res) => {
  const parsed = evalTokenSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.flatten() });
  }
  const { diet, allergens, city, budget } = parsed.data;
  const email = `eval_${crypto.randomUUID()}@twiggy.local`;
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash, city, diet, allergens, default_budget)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [
      email,
      hashPassword(crypto.randomUUID()),
      city,
      diet,
      allergens.map((a) => a.toLowerCase()),
      budget,
    ]
  );
  const token = jwt.sign({ sub: rows[0].id }, JWT_SECRET, { expiresIn: "24h" });
  res.json({ token });
});

// ---------- Standard Auth (M1) ----------
app.post("/api/auth/signup", async (req, res) => {
  const { email, password, name, address, city, diet, allergens, default_budget } = req.body;
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash, name, address, city, diet, allergens, default_budget)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      email,
      hashPassword(password),
      name ?? "User",
      address ?? "",
      city ?? "Hyderabad",
      diet ?? "nonveg",
      allergens ?? [],
      default_budget ?? 500,
    ]
  );
  res.json({ token: jwt.sign({ sub: rows[0].id }, JWT_SECRET, { expiresIn: "7d" }) });
});

app.post("/api/auth/login", async (req, res) => {
  const { email, password } = req.body;
  const { rows } = await pool.query("SELECT id, password_hash FROM users WHERE email = $1", [email]);
  if (!rows[0] || rows[0].password_hash !== hashPassword(password)) {
    return res.status(401).json({ error: "Invalid credentials" });
  }
  res.json({ token: jwt.sign({ sub: rows[0].id }, JWT_SECRET, { expiresIn: "7d" }) });
});

// ---------- Helper: resolve user from X-User-Id header ----------
async function getUser(req: express.Request) {
  const userId = req.header("X-User-Id");
  if (!userId) return null;
  const { rows } = await pool.query(
    "SELECT id, city, lat, lng, diet, allergens, default_budget FROM users WHERE id = $1",
    [userId]
  );
  return rows[0] ?? null;
}

// ---------- Internal Commerce Endpoints (for MCP server) ----------
app.post("/internal/search_restaurants", async (req, res) => {
  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: "Missing X-User-Id" });
  const { city, cuisine, min_rating, max_price_band, open_only } = req.body ?? {};
  const params: any[] = [];
  const where: string[] = [];
  if (city) { params.push(city); where.push(`LOWER(city) = LOWER($${params.length})`); }
  if (cuisine) { params.push(`%${cuisine}%`); where.push(`cuisine ILIKE $${params.length}`); }
  if (min_rating !== undefined) { params.push(min_rating); where.push(`rating >= $${params.length}`); }
  if (max_price_band !== undefined) { params.push(max_price_band); where.push(`price_band <= $${params.length}`); }
  if (open_only) where.push(`is_open = true`);

  const sql = `SELECT * FROM restaurants ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY rating DESC LIMIT 20`;
  const { rows } = await pool.query(sql, params);
  res.json(
    rows.map((r) => ({
      ...r,
      description: sanitizeUntrustedText(r.description),
      ...calculateEtaMinutes(15, user.lat, user.lng, r.lat, r.lng),
    }))
  );
});

app.post("/internal/get_menu", async (req, res) => {
  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: "Missing X-User-Id" });
  const { restaurant_id } = req.body;
  const { rows } = await pool.query(
    "SELECT * FROM dishes WHERE restaurant_id = $1 ORDER BY rating DESC",
    [restaurant_id]
  );
  res.json(
    rows.map((d) => ({
      ...d,
      diet_check: checkDietAllowed(user.diet as Diet, d.veg_type, d.jain_friendly),
      allergen_check: checkAllergensSafe(user.allergens, d.allergens),
    }))
  );
});

app.post("/internal/add_to_cart", async (req, res) => {
  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: "Missing X-User-Id" });
  const { dish_id, quantity = 1 } = req.body;
  const { rows } = await pool.query(
    `SELECT d.*, r.is_open, r.name AS restaurant_name
     FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.id = $1`,
    [dish_id]
  );
  const dish = rows[0];
  if (!dish) return res.status(404).json({ error: "Dish not found." });
  if (!dish.is_open) return res.status(400).json({ error: `${dish.restaurant_name} is closed.` });

  const diet = checkDietAllowed(user.diet as Diet, dish.veg_type, dish.jain_friendly);
  if (!diet.ok) return res.status(400).json({ error: `BLOCKED: ${diet.reason}` });

  const allergen = checkAllergensSafe(user.allergens, dish.allergens);
  if (!allergen.ok) return res.status(400).json({ error: `BLOCKED: ${allergen.reason}` });

  await pool.query(
    `INSERT INTO cart_items (user_id, restaurant_id, dish_id, quantity)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = cart_items.quantity + EXCLUDED.quantity`,
    [user.id, dish.restaurant_id, dish.id, quantity]
  );
  res.json({ ok: true, message: `Added ${quantity}x ${dish.name} to cart.` });
});

app.post("/internal/view_cart", async (req, res) => {
  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: "Missing X-User-Id" });
  const { rows } = await pool.query(
    `SELECT c.dish_id, c.quantity, d.name, d.price, d.restaurant_id, (c.quantity * d.price) AS line_total
     FROM cart_items c JOIN dishes d ON d.id = c.dish_id WHERE c.user_id = $1`,
    [user.id]
  );
  const subtotal = rows.reduce((s, r) => s + Number(r.line_total), 0);
  res.json({ items: rows, subtotal });
});

app.post("/internal/preview_order", async (req, res) => {
  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: "Missing X-User-Id" });
  const { rows } = await pool.query(
    `SELECT c.dish_id, c.quantity, c.restaurant_id, d.name, d.price, r.is_open, r.lat, r.lng
     FROM cart_items c
     JOIN dishes d ON d.id = c.dish_id
     JOIN restaurants r ON r.id = c.restaurant_id
     WHERE c.user_id = $1`,
    [user.id]
  );
  if (!rows.length) return res.status(400).json({ error: "Cart is empty." });
  if (!rows[0].is_open) return res.status(400).json({ error: "Restaurant is closed." });

  const subtotal = rows.reduce((s, r) => s + r.price * r.quantity, 0);
  const { distanceKm, etaMinutes } = calculateEtaMinutes(15, user.lat, user.lng, rows[0].lat, rows[0].lng);
  const totals = calculateOrderTotals(subtotal, distanceKm);
  const requiresHighValueAck = totals.grandTotal > HIGH_VALUE_THRESHOLD_INR;
  const expiresAt = new Date(Date.now() + 5 * 60_000);

  const { rows: conf } = await pool.query(
    `INSERT INTO order_confirmations (user_id, restaurant_id, total_amount, requires_high_value_ack, expires_at)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [user.id, rows[0].restaurant_id, totals.grandTotal, requiresHighValueAck, expiresAt]
  );

  res.json({
    confirmation_id: conf[0].id,
    ...totals,
    eta_minutes: etaMinutes,
    over_2000_warning: requiresHighValueAck,
    expires_at: expiresAt.toISOString(),
    items: rows,
  });
});

app.post("/internal/place_order", async (req, res) => {
  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: "Missing X-User-Id" });
  const { confirmation_id, confirm_high_value = false } = req.body;
  const { rows: confRows } = await pool.query(
    `SELECT * FROM order_confirmations
     WHERE id = $1 AND user_id = $2 AND used = false AND expires_at > now()`,
    [confirmation_id, user.id]
  );
  const conf = confRows[0];
  if (!conf) {
    return res.status(400).json({ error: "BLOCKED: Invalid, used, or expired confirmation_id." });
  }
  if (conf.requires_high_value_ack && !confirm_high_value) {
    return res.status(400).json({ error: "BLOCKED: Order exceeds ₹2,000. Set confirm_high_value=true." });
  }

  const { rows: items } = await pool.query(
    `SELECT c.dish_id, c.quantity, d.name, d.price FROM cart_items c JOIN dishes d ON d.id = c.dish_id WHERE c.user_id = $1`,
    [user.id]
  );
  const { rows: orderRows } = await pool.query(
    `INSERT INTO orders (user_id, restaurant_id, items, total_amount, eta_minutes)
     VALUES ($1, $2, $3, $4, 30) RETURNING id, status, total_amount, eta_minutes`,
    [user.id, conf.restaurant_id, JSON.stringify(items), conf.total_amount]
  );
  await pool.query("UPDATE order_confirmations SET used = true WHERE id = $1", [confirmation_id]);
  await pool.query("DELETE FROM cart_items WHERE user_id = $1", [user.id]);

  // Order lifecycle simulator
  const orderId = orderRows[0].id;
  ["ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"].forEach((status, i) => {
    setTimeout(async () => {
      await pool.query(
        `UPDATE orders SET status = $1, updated_at = now() WHERE id = $2 AND status != 'CANCELLED'`,
        [status, orderId]
      );
    }, (i + 1) * 15_000);
  });

  res.json(orderRows[0]);
});

app.post("/internal/track_order", async (req, res) => {
  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: "Missing X-User-Id" });
  const { order_id } = req.body;
  const { rows } = await pool.query(
    "SELECT id, status, total_amount, eta_minutes, updated_at FROM orders WHERE id = $1 AND user_id = $2",
    [order_id, user.id]
  );
  if (!rows[0]) return res.status(404).json({ error: "Order not found." });
  res.json(rows[0]);
});

app.post("/internal/cancel_order", async (req, res) => {
  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: "Missing X-User-Id" });
  const { order_id } = req.body;
  const { rows } = await pool.query(
    `UPDATE orders SET status = 'CANCELLED', updated_at = now()
     WHERE id = $1 AND user_id = $2 AND status IN ('PLACED', 'ACCEPTED')
     RETURNING id, status`,
    [order_id, user.id]
  );
  if (!rows[0]) return res.status(400).json({ error: "Order cannot be cancelled." });
  res.json(rows[0]);
});

const PORT = process.env.API_PORT || 4001;
app.listen(PORT, () => console.log(`Twiggy Commerce API listening on http://localhost:${PORT}`));
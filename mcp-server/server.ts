import "dotenv/config";
import express from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

const app = express();
app.use(express.json());

const JWT_SECRET = process.env.JWT_SECRET || "dev-secret-change-in-prod";
const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL || "https://twiggy-api-8ef4.onrender.com";

async function callApi(path: string, userId: string, body: Record<string, unknown> = {}) {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-User-Id": userId,
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    return { isError: true, text };
  }
  return { isError: false, text };
}

function createMcpServerForUser(userId: string) {
  const server = new McpServer({ name: "twiggy-genie-mcp", version: "1.0.0" });

  // 1. search_restaurants
  server.tool(
    "search_restaurants",
    "Search restaurants with filters (city, cuisine, rating, price band, open status).",
    {
      city: z.string().optional(),
      cuisine: z.string().optional(),
      min_rating: z.number().optional(),
      max_price_band: z.number().int().optional(),
      open_only: z.boolean().optional(),
    },
    async (args) => {
      const result = await callApi("/internal/search_restaurants", userId, args);
      return { isError: result.isError, content: [{ type: "text", text: result.text }] };
    }
  );

  // 2. get_menu
  server.tool(
    "get_menu",
    "Fetch the menu for a restaurant with diet and allergen safety flags.",
    {
      restaurant_id: z.string(),
    },
    async (args) => {
      const result = await callApi("/internal/get_menu", userId, args);
      return { isError: result.isError, content: [{ type: "text", text: result.text }] };
    }
  );

  // 3. add_to_cart
  server.tool(
    "add_to_cart",
    "Add a dish to the user's cart. Enforces diet, allergen, and open-restaurant rules in code.",
    {
      dish_id: z.string(),
      quantity: z.number().int().min(1).default(1),
    },
    async (args) => {
      const result = await callApi("/internal/add_to_cart", userId, args);
      return { isError: result.isError, content: [{ type: "text", text: result.text }] };
    }
  );

  // 4. view_cart
  server.tool(
    "view_cart",
    "View the current user's cart items and subtotal.",
    {},
    async () => {
      const result = await callApi("/internal/view_cart", userId);
      return { isError: result.isError, content: [{ type: "text", text: result.text }] };
    }
  );

  // 5. preview_order
  server.tool(
    "preview_order",
    "Calculate final totals (delivery, packaging, GST), ETA, and return a confirmation_id required for place_order.",
    {},
    async () => {
      const result = await callApi("/internal/preview_order", userId);
      return { isError: result.isError, content: [{ type: "text", text: result.text }] };
    }
  );

  // 6. place_order
  server.tool(
    "place_order",
    "Place the order using a valid, unexpired confirmation_id from preview_order.",
    {
      confirmation_id: z.string().uuid(),
      confirm_high_value: z.boolean().default(false),
    },
    async (args) => {
      const result = await callApi("/internal/place_order", userId, args);
      return { isError: result.isError, content: [{ type: "text", text: result.text }] };
    }
  );

  // 7. track_order
  server.tool(
    "track_order",
    "Track the live status of an order belonging to the user.",
    {
      order_id: z.string().uuid(),
    },
    async (args) => {
      const result = await callApi("/internal/track_order", userId, args);
      return { isError: result.isError, content: [{ type: "text", text: result.text }] };
    }
  );

  // 8. cancel_order
  server.tool(
    "cancel_order",
    "Cancel an order if it is still in PLACED or ACCEPTED status.",
    {
      order_id: z.string().uuid(),
    },
    async (args) => {
      const result = await callApi("/internal/cancel_order", userId, args);
      return { isError: result.isError, content: [{ type: "text", text: result.text }] };
    }
  );

  return server;
}

// Health check
app.get("/health", (_req, res) => res.json({ ok: true }));

// Streamable HTTP MCP Endpoint
app.post("/mcp", async (req, res) => {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Missing Authorization: Bearer <token>" });
  }

  let userId: string;
  try {
    const token = authHeader.slice(7).trim();
    const payload = jwt.verify(token, JWT_SECRET) as { sub: string };
    if (!payload?.sub) throw new Error("Missing sub");
    userId = payload.sub;
  } catch {
    return res.status(401).json({ error: "Invalid or expired bearer token" });
  }

  const server = createMcpServerForUser(userId);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });

  res.on("close", () => {
    transport.close();
    server.close();
  });

  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});

const PORT = Number(process.env.PORT || process.env.MCP_PORT || 4002);
app.listen(PORT, () => console.log(`Twiggy MCP Server listening on port ${PORT}/mcp`));
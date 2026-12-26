import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import pg from "pg";

async function seed() {
  const client = new pg.Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });

  await client.connect();
  console.log("Connected to Postgres. Reading JSON files...");

  const dataDir = path.resolve("data");
  const restaurants = JSON.parse(
    fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf8")
  );
  const dishes = JSON.parse(
    fs.readFileSync(path.join(dataDir, "dishes.json"), "utf8")
  );

  try {
    await client.query("BEGIN");

    // Batch insert restaurants
    const rValues: any[] = [];
    const rPlaceholders = restaurants.map((r: any, i: number) => {
      const b = i * 11;
      rValues.push(
        r.id, r.name, r.city, r.cuisine, r.description,
        r.lat, r.lng, r.rating, r.open_hours, r.is_open, r.price_band
      );
      return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7},$${b + 8},$${b + 9},$${b + 10},$${b + 11})`;
    });

    await client.query(
      `INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
       VALUES ${rPlaceholders.join(",")}
       ON CONFLICT (id) DO NOTHING`,
      rValues
    );
    console.log(`Inserted ${restaurants.length} restaurants.`);

    // Batch insert dishes in chunks of 200
    const chunkSize = 200;
    for (let start = 0; start < dishes.length; start += chunkSize) {
      const chunk = dishes.slice(start, start + chunkSize);
      const dValues: any[] = [];
      const dPlaceholders = chunk.map((d: any, i: number) => {
        const b = i * 10;
        dValues.push(
          d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly,
          d.spice_level, d.allergens ?? [], d.price, d.prep_minutes, d.rating
        );
        return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7},$${b + 8},$${b + 9},$${b + 10})`;
      });

      await client.query(
        `INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
         VALUES ${dPlaceholders.join(",")}
         ON CONFLICT (id) DO NOTHING`,
        dValues
      );
    }
    console.log(`Inserted ${dishes.length} dishes.`);

    await client.query("COMMIT");
    const counts = await client.query(`
      SELECT (SELECT count(*) FROM restaurants) AS restaurants, (SELECT count(*) FROM dishes) AS dishes
    `);
    console.log("Seed complete:", counts.rows[0]);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    await client.end();
  }
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
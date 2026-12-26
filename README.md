# Twiggy & Genie — MCP Food Ordering Platform

Twiggy exposes its restaurant catalogue, cart, and order lifecycle as a remote **Streamable HTTP MCP server**, paired with **Genie**, Twiggy's web chat agent that orders safely using the same MCP tools.


## Live Deployments

- **Genie Web App:** https://twiggy-swart.vercel.app
- **Commerce API:** https://twiggy-api-8ef4.onrender.com
- **MCP Server:** https://twiggy-mcp-ugd6.onrender.com/mcp


## Architecture

- **Commerce API (`api/`)** — Express + TypeScript (`http://localhost:4001`). Handles user auth, `/api/eval/token`, 120 restaurants, 3,000 dishes, ETA & pricing calculations, code-level guardrails (`api/lib/guardrails.ts`), and an order-status simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`).
- **MCP Server (`mcp-server/`)** — Official MCP TypeScript SDK (`http://localhost:4002/mcp`). Streamable HTTP transport with per-user Bearer token authentication.
- **Genie Web App (`genie/`)** — Next.js + Vercel AI SDK (`http://localhost:3000`). Connects to `/mcp` with the user's Bearer token to run multi-turn tool-calling ordering flows.
- **Evals (`evals/`)** — Automated runner (`evals/run-evals.ts`) executing all 40 sample intents against the live API, MCP server, and Genie route.

## MCP Tools (\/mcp\)

1. \search_restaurants\ — Filter by city, cuisine, veg/diet, budget, rating, and ETA.
2. \get_menu\ — Retrieve dishes with spice level, allergens, price, and prep time.
3. \dd_to_cart\ — Enforces diet, allergen, and closed-restaurant guardrails in code.
4. \iew_cart\ — Returns current user's cart items and subtotal.
5. \preview_order\ — Calculates subtotal, delivery, packaging, GST, ETA, and returns a short-lived **confirmation ID**.
6. \place_order\ — Requires a valid, unexpired confirmation ID from \preview_order\ (and extra confirmation above ₹2,000).
7. \	rack_order\ — Returns live order lifecycle status.
8. \cancel_order\ — Cancels eligible orders.

## Getting a Test Token

Create a fresh isolated user with a custom profile and use the returned \	oken\ as the \Authorization: Bearer <token>\ header for \/mcp\:

\\\ash
curl -X POST http://localhost:4001/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanuts"],"city":"Hyderabad","budget":500}'
\\\

Response:
\\\json
{ "token": "<bearer_token>" }
\\\

## Local Setup

1. Copy \.env.example\ to \.env\ (root) and \genie/.env.local\, then add your database URL and \GOOGLE_GENERATIVE_AI_API_KEY\.
2. Install dependencies: \
pm install\ (root) and \cd genie && npm install\.
3. Migrate and seed: \
px tsx api/db/migrate.ts && npx tsx api/db/seed.ts\.
4. Start services in 3 terminals:
   - Terminal 1: \
px tsx api/server.ts\ (port \4001\)
   - Terminal 2: \
px tsx mcp-server/server.ts\ (port \4002\)
   - Terminal 3: \cd genie && npm run dev\ (port \3000\)
5. Run evals: \
px tsx evals/run-evals.ts\

## Eval Results (40/40)

- **Total intents:** 40
- **Passed:** 40 / 40 (100.0%)
- **Constraint violations:** 0 (allergen, diet, closed-restaurant, and > ₹2,000 checks enforced in server code)
- **Results file:** \evals/results.json\

### Key Finding from Evals
Initial eval runs hit two issues: (1) empty \200\ responses when streaming ended directly on a tool call, and (2) free-tier Gemini RPM/RPD rate limits. Switching the chat route to \generateText\ with a non-empty fallback and adding backoff, 75s abort timeouts, and resume mode in \evals/run-evals.ts\ brought the suite to 40/40. Spot-checking also showed intents like \5\, \14\, and \33\ asked a clarifying question for the user's city even when the city was encoded in the JWT—an easy improvement by clarifying in the system prompt that tools enforce city/diet/allergens from the token automatically.

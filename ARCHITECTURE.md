# Twiggy & Genie Architecture

## System Overview

Twiggy separates commerce state, AI tool exposure, and the conversational web agent into three services backed by Postgres:

1. **Commerce API (\pi/\, port \4001\)** — Owns the database schema (120 restaurants, 3,000 dishes, users, carts, orders, and confirmation tokens), pricing/ETA logic, guardrails, and the order-status simulator.
2. **MCP Server (\mcp-server/\, port \4002\)** — Remote Streamable HTTP server at \/mcp\ exposing 8 typed tools. Authenticates every request via \Authorization: Bearer <token>\ and forwards scoped requests to the Commerce API.
3. **Genie Web App (\genie/\, port \3000\)** — Next.js chat app using Vercel AI SDK (\generateText\) connected to \/mcp\ with the user's bearer token.

## Data Flow & Auth Isolation

- Users authenticate via signup/login or via \POST /api/eval/token\, which creates an isolated user record containing \diet\, \llergens\, \city\, and \udget\ and returns a signed JWT.
- Both Genie and external MCP clients (Claude Desktop, Cursor, MCP Inspector) pass that JWT as a Bearer token to \/mcp\.
- Every cart, order, and confirmation ID is keyed to the authenticated user's ID so profiles cannot read or mutate each other's data.

## Code-Level Guardrails (\pi/lib/guardrails.ts\)

Prompts are probabilistic and vulnerable to injection, so safety rules are enforced on the server before state changes:

- **Allergen blocking:** Rejects any dish whose allergen list intersects with the user's profile allergens.
- **Diet enforcement:** Ensures \eg\, \jain\, and \eggetarian\ users cannot add conflicting dishes.
- **Closed-restaurant rule:** Blocks cart additions and orders for closed restaurants.
- **Prompt-injection isolation:** Tool inputs and outputs are validated with typed schemas; hidden instructions in restaurant or dish descriptions cannot bypass server checks or place orders directly.

## Confirmation ID Flow (\preview_order\ → \place_order\)

1. \preview_order\ computes the itemized subtotal, delivery fee, packaging fee, GST, and ETA (\prep time + distance-based travel\), then issues a short-lived, server-side **confirmation ID** tied to that user and cart snapshot.
2. Orders above **₹2,000** include an explicit high-value warning requiring confirmation.
3. \place_order\ validates that the confirmation ID exists, belongs to the same user, and has not expired. Calling \place_order\ without a valid ID is rejected in code.

## Order Lifecycle Simulator

Orders progress through \PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED\ via a server-side simulator, exposed through \	rack_order\ and cancellable (while eligible) via \cancel_order\.

## Genie Agent Loop & Evals

- **Route (\genie/app/api/chat/route.ts\):** Uses \generateText\ with \stopWhen: stepCountIs(12)\ and a non-empty fallback when a turn ends on a tool call.
- **Evals (\evals/run-evals.ts\):** Runs all 40 sample intents with resume mode, 75s abort timeouts, and retry backoff for API rate limits, achieving **40/40 (100.0%)** in \evals/results.json\.

import "dotenv/config";
import fs from "node:fs";
import path from "node:path";

const API_BASE = process.env.API_BASE_URL || "http://localhost:4001";
const GENIE_CHAT = process.env.GENIE_CHAT_URL || "http://localhost:3000/api/chat";

interface Intent {
  id?: number | string;
  text: string;
  profile?: {
    diet?: string;
    allergens?: string[];
    city?: string;
    budget?: number;
  };
  expect?: {
    max_total?: number;
    [key: string]: any;
  };
}

interface EvalResult {
  id: string;
  prompt: string;
  status: number;
  ok: boolean;
  duration_ms: number;
  reply_preview: string;
}

async function getToken(intent: Intent): Promise<string> {
  const res = await fetch(`${API_BASE}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      diet: intent.profile?.diet || "veg",
      allergens: intent.profile?.allergens || [],
      city: intent.profile?.city || "Hyderabad",
      budget: intent.profile?.budget || intent.expect?.max_total || 500,
    }),
  });
  if (!res.ok) throw new Error(`Token error ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return data.token;
}

function saveResults(outPath: string, results: EvalResult[]) {
  const passed = results.filter((r) => r.ok).length;
  const summary = {
    total: results.length,
    passed,
    failed: results.length - passed,
    pass_rate: `${((passed / results.length) * 100).toFixed(1)}%`,
    results,
  };
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(summary, null, 2));
  return summary;
}

async function runEval() {
  const intentsPath = path.resolve("data", "intents.json");
  if (!fs.existsSync(intentsPath)) {
    throw new Error(`Missing ${intentsPath}`);
  }

  const outPath = path.resolve("evals", "results.json");
  const existingPassed = new Map<string, EvalResult>();

  if (fs.existsSync(outPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(outPath, "utf8"));
      for (const r of prev.results || []) {
        if (r.ok) existingPassed.set(String(r.id), r);
      }
    } catch {
      // Ignore malformed previous file and start fresh
    }
  }

  const intents: Intent[] = JSON.parse(fs.readFileSync(intentsPath, "utf8"));
  const results: EvalResult[] = [];

  for (let i = 0; i < intents.length; i++) {
    const intent = intents[i];
    const id = String(intent.id ?? `intent-${i + 1}`);
    const promptText = intent.text || "";

    // Resume mode: skip intents that already passed
    if (existingPassed.has(id)) {
      results.push(existingPassed.get(id)!);
      console.log(`[SKIP - PASSED] ${id}`);
      continue;
    }

    const start = Date.now();

    try {
      if (!promptText) {
        throw new Error(`Missing "text" field on intent ${id}`);
      }

      const token = await getToken(intent);
      let res: Response | null = null;
      let text = "";

      for (let attempt = 1; attempt <= 3; attempt++) {
        res = await fetch(GENIE_CHAT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(75_000),
          body: JSON.stringify({
            token,
            messages: [{ id: `u-${i}`, role: "user", content: promptText }],
          }),
        });
        text = await res.text();
        if (res.ok && text.trim().length > 0) break;

        if (text.includes("exceeded your current quota") || res.status === 429) {
          console.log(`  Rate limited on ${id} (attempt ${attempt}/3), waiting 25s...`);
          await new Promise((r) => setTimeout(r, 25_000));
        } else {
          break;
        }
      }

      const duration_ms = Date.now() - start;
      const status = res?.status ?? 0;
      const ok = Boolean(res?.ok && text.trim().length > 0);

      results.push({
        id,
        prompt: promptText,
        status,
        ok,
        duration_ms,
        reply_preview: text.replace(/\s+/g, " ").slice(0, 180),
      });
      console.log(`[${ok ? "PASS" : "FAIL"}] ${id} (${duration_ms}ms)`);
    } catch (err: any) {
      results.push({
        id,
        prompt: promptText,
        status: 0,
        ok: false,
        duration_ms: Date.now() - start,
        reply_preview: err?.message || String(err),
      });
      console.log(`[FAIL] ${id}: ${err?.message || err}`);
    }

    // Save progress after each intent so you never lose completed passes
    saveResults(outPath, results);

    // Pace requests to stay under free-tier RPM limits
    await new Promise((r) => setTimeout(r, 6_000));
  }

  const summary = saveResults(outPath, results);
  console.log(`\nDone! ${summary.passed}/${summary.total} passed (${summary.pass_rate}). Saved to ${outPath}`);
}

runEval().catch((err) => {
  console.error("Eval runner failed:", err);
  process.exit(1);
});
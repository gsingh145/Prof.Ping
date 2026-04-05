import { HfInference } from "@huggingface/inference";

// ---------- TYPES ----------
export interface ParsedIntent {
  repo: string | null;            // "org/repo" or null → use workspace default
  service: string | null;         // e.g. "payments", "auth-service"
  filePath: string | null;        // e.g. "services/payments/handler.ts"
  relatedKeywords: string[];      // semantically expanded terms for broader PR matching
  raw: string;                    // original query
}

// ---------- CLIENT ----------
// Free serverless inference — just needs a HF read token (hf_...)
// Get one at: https://huggingface.co/settings/tokens
const hf = new HfInference(process.env.HF_TOKEN);
const MODEL = "meta-llama/Llama-3.1-8B-Instruct";

// ---------- JSON SCHEMA (enforces structured output) ----------
const RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    repo:            { type: ["string", "null"] },
    service:         { type: ["string", "null"] },
    filePath:        { type: ["string", "null"] },
    relatedKeywords: { type: "array", items: { type: "string" } },
  },
  required: ["repo", "service", "filePath", "relatedKeywords"],
};

// ---------- SYSTEM PROMPT ----------
const SYSTEM_PROMPT = `You are an intent parser for a developer tool called Prof. Ping.
Your job is to extract structured information from a Slack slash command query.

The user types something like:
  /expert payments
  /expert org/repo:payments
  /expert services/payments/handler.ts
  /expert auth service
  /expert the new checkout flow

Extract the following fields as JSON — nothing else, no markdown, no explanation:
{
  "repo": string | null,           // GitHub repo in "owner/name" format if explicitly mentioned, otherwise null
  "service": string | null,        // The primary service or feature keyword (e.g. "payments", "checkout", "auth")
  "filePath": string | null,       // A file path if the query looks like one (contains "/" and an extension), otherwise null
  "relatedKeywords": string[]      // 3–7 semantically related keywords for broader PR/file matching (see rules below)
}

Rules:
- If the query is "org/repo:service", set repo = "org/repo" and service = "service"
- If the query looks like a file path (e.g. "services/payments/handler.ts"), set filePath to that value and service to the directory segment most likely to be the service name
- Otherwise extract the main topic/service keyword and put it in "service"
- Strip filler words like "the", "new", "for", "flow", "feature", "module"

Semantic path expansion rules for "relatedKeywords":
- Include common filename patterns for the domain: e.g. "payments" → ["payment", "billing", "invoice", "checkout", "charge", "stripe", "transaction"]
- Include likely directory/path segments: e.g. "auth" → ["login", "oauth", "token", "session", "jwt", "middleware/auth", "passport"]
- Include related internal service names and abbreviations engineers commonly use: e.g. "notifications" → ["notif", "notify", "email", "webhook", "push", "alerts", "mailer"]
- If the query is a file path, also expand from the parent directory name and file name stem
- Do NOT include the primary service keyword itself in relatedKeywords (it is already captured in "service")
- Keep keywords lowercase, short, and grep-friendly (no spaces)
- Always return valid JSON with exactly those four keys`;

// ---------- PARSE INTENT ----------
export async function parseIntent(rawQuery: string): Promise<ParsedIntent> {
  const response = await hf.chatCompletion({
    model: MODEL,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user",   content: rawQuery.trim() },
    ],
    max_tokens: 256,
    temperature: 0.1,
    response_format: {
      type: "json_schema",
      json_schema: { name: "ParsedIntent", schema: RESPONSE_SCHEMA },
    } as any,
  });

  const text = response.choices[0]?.message?.content ?? "";

  let parsed: {
    repo: string | null;
    service: string | null;
    filePath: string | null;
    relatedKeywords: string[];
  };

  try {
    parsed = JSON.parse(text.trim());
    if (!Array.isArray(parsed.relatedKeywords)) parsed.relatedKeywords = [];
  } catch {
    // Fallback: treat the whole query as a service keyword
    parsed = { repo: null, service: rawQuery.trim(), filePath: null, relatedKeywords: [] };
  }

  return {
    repo:            parsed.repo ?? null,
    service:         parsed.service ?? null,
    filePath:        parsed.filePath ?? null,
    relatedKeywords: parsed.relatedKeywords ?? [],
    raw:             rawQuery,
  };
}
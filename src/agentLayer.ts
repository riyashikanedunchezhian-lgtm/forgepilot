import fs from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { PlanItem, PlanResponse, Resources, WindowDef } from "./types";

export const MODEL = process.env.FORGEPILOT_MODEL || "claude-sonnet-4-5";

export function llmAvailable(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY) && process.env.FORGEPILOT_OFFLINE !== "1";
}

async function askLLM(
  system: string,
  user: string,
  maxTokens = 800
): Promise<string | null> {
  if (!llmAvailable()) return null;
  try {
    const client = new Anthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
      timeout: 15_000,
      maxRetries: 1,
    });
    const msg = await client.messages.create({
      model: MODEL,
      max_tokens: maxTokens,
      temperature: 0,
      system,
      messages: [{ role: "user", content: user }],
    });
    return msg.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
  } catch (err) {
    console.warn(`[llm] falling back offline: ${String(err)}`);
    return null;
  }
}

const PARSE_SYSTEM = `You convert a factory maintenance supervisor's note into JSON.
Return ONLY a JSON object, no prose, with exactly these keys:
  "parts": {part_name_singular_lowercase: integer stock count}
  "technicians": [{"name": str, "free_windows": [window ids]}]
Rules:
- Only include parts / technicians explicitly mentioned.
- Map times to the window ids given in WINDOWS by matching their labels
  (today/tonight -> the "Today" window, tomorrow -> "Tomorrow", Sunday/weekend -> "Sunday").
- "all week" / "available" with no time = every window id.
- "no spare X" / "out of X" = X: 0.
- A technician who is "off", "unavailable" or "on leave" gets free_windows: [].

EXAMPLES (WINDOWS: W1=Today 18:00, W2=Tomorrow 06:00, W3=Sunday)
Input: 2 spare bearings, Ramesh free Sunday
Output: {"parts": {"bearing": 2}, "technicians": [{"name": "Ramesh", "free_windows": ["W3"]}]}
Input: no motors left. Ramesh is on leave, Priya can do tomorrow morning or Sunday
Output: {"parts": {"motor": 0}, "technicians": [{"name": "Ramesh", "free_windows": []}, {"name": "Priya", "free_windows": ["W2", "W3"]}]}
Input: 1 motor and 3 bearings in stock, Ramesh available all week
Output: {"parts": {"motor": 1, "bearing": 3}, "technicians": [{"name": "Ramesh", "free_windows": ["W1", "W2", "W3"]}]}
`;

const NUM_WORDS: Record<string, number> = {
  no: 0,
  zero: 0,
  one: 1,
  a: 1,
  an: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
};

const KNOWN_PARTS = ["motor", "bearing", "belt", "seal", "pump", "gearbox", "sensor"];

function windowsFromText(text: string, windows: WindowDef[]): string[] {
  const t = text.toLowerCase();
  const ids = windows.map((w) => w.id);
  if (/\b(on leave|off|unavailable|not available|absent|sick)\b/.test(t)) {
    return [];
  }
  if (
    /\b(all week|any ?time|available|every day|all windows)\b/.test(t) &&
    !/\b(today|tonight|tomorrow|sunday|weekend|morning)\b/.test(t)
  ) {
    return ids;
  }
  const found: string[] = [];
  for (const w of windows) {
    const label = w.label.toLowerCase();
    const keyWords = (label.match(/[a-z]+/g) ?? []).filter((k) => k !== "at");
    let hit = keyWords.some((k) => t.includes(k));
    if (label.startsWith("today") && /\b(tonight|evening)\b/.test(t)) {
      hit = true;
    }
    if (label.includes("tomorrow") && /\bmorning\b/.test(t) && !t.includes("tomorrow")) {
      hit = true;
    }
    if (label.includes("sunday") && t.includes("weekend")) {
      hit = true;
    }
    if (hit) {
      found.push(w.id);
    }
  }
  return found;
}

export interface ParsedResources {
  parts: Record<string, number>;
  technicians: { name: string; free_windows: string[] }[];
}

export function ruleParse(text: string, windows: WindowDef[]): ParsedResources {
  const parts: Record<string, number> = {};
  const lower = text.toLowerCase();

  const qtyRe = /\b(no|zero|one|two|three|four|five|a|an|\d+)\s+(?:spare\s+)?([a-z]+?)s?\b/g;
  for (const m of lower.matchAll(qtyRe)) {
    const qtyRaw = m[1];
    const name = m[2];
    if (KNOWN_PARTS.includes(name)) {
      parts[name] = /^\d+$/.test(qtyRaw) ? Number.parseInt(qtyRaw, 10) : NUM_WORDS[qtyRaw];
    }
  }

  const outOfRe = /\bout of ([a-z]+?)s?\b/g;
  for (const m of lower.matchAll(outOfRe)) {
    if (KNOWN_PARTS.includes(m[1])) {
      parts[m[1]] = 0;
    }
  }

  const technicians: { name: string; free_windows: string[] }[] = [];
  for (const clause of text.split(/[.;\n]|,(?=\s*[A-Z])/)) {
    const nm = clause.match(
      /\b([A-Z][a-z]{2,})\b(?=\s+(?:is|can|will|free|available|off|on|works?))/
    );
    if (nm && !["no", "tomorrow", "today", "sunday"].includes(nm[1].toLowerCase())) {
      technicians.push({
        name: nm[1],
        free_windows: windowsFromText(clause, windows),
      });
    }
  }

  return { parts, technicians };
}

function extractJson(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const data = JSON.parse(m[0]) as Record<string, unknown>;
    if (
      (data.parts !== undefined && (typeof data.parts !== "object" || Array.isArray(data.parts))) ||
      (data.technicians !== undefined && !Array.isArray(data.technicians))
    ) {
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

function cleanParsed(data: Record<string, unknown>, windows: WindowDef[]): ParsedResources {
  const valid = new Set(windows.map((w) => w.id));
  const parts: Record<string, number> = {};
  const rawParts = (data.parts as Record<string, unknown>) ?? {};
  for (const [k, v] of Object.entries(rawParts)) {
    const norm = k.toLowerCase().endsWith("s") ? k.toLowerCase().slice(0, -1) : k.toLowerCase();
    const num = Math.max(0, Math.trunc(Number(v)));
    if (!Number.isFinite(num)) throw new Error("Invalid part count");
    parts[norm] = num;
  }

  const technicians: { name: string; free_windows: string[] }[] = [];
  const rawTechs = (data.technicians as unknown[]) ?? [];
  for (const t of rawTechs) {
    if (!t || typeof t !== "object") continue;
    const obj = t as { name?: unknown; free_windows?: unknown };
    if (!obj.name) continue;
    const wins = Array.isArray(obj.free_windows)
      ? obj.free_windows.filter((w): w is string => typeof w === "string" && valid.has(w))
      : [];
    technicians.push({ name: String(obj.name), free_windows: wins });
  }

  return { parts, technicians };
}

export async function parseText(
  text: string,
  windows: WindowDef[]
): Promise<{ parsed: ParsedResources; source: "llm" | "rules" }> {
  const legend = windows.map((w) => `${w.id}=${w.label}`).join(", ");
  const raw = await askLLM(PARSE_SYSTEM, `WINDOWS: ${legend}\nInput: ${text}\nOutput:`, 400);
  const data = extractJson(raw);
  if (data) {
    try {
      return { parsed: cleanParsed(data, windows), source: "llm" };
    } catch {
      // fall through to rules
    }
  }
  return {
    parsed: cleanParsed(ruleParse(text, windows) as unknown as Record<string, unknown>, windows),
    source: "rules",
  };
}

export function applyToResources(resources: Resources, parsed: ParsedResources): Resources {
  const out = JSON.parse(JSON.stringify(resources)) as Resources;
  Object.assign(out.parts, parsed.parts ?? {});
  if (parsed.technicians && parsed.technicians.length > 0) {
    out.technicians = parsed.technicians;
  }
  return out;
}

interface ManualDoc {
  id: string;
  source: string;
  machines: string[];
  keywords: string[];
  text: string;
}

const FALLBACK_CORPUS: ManualDoc[] = [
  {
    id: "MAN-MOT-014",
    source: "Drive Motor Service Manual, p.14",
    machines: ["A", "C"],
    keywords: ["motor", "vibration", "winding", "overheat", "temperature", "repair"],
    text: "Sustained vibration above 7.1 mm/s RMS together with winding temperature above 95 C indicates bearing or insulation degradation. Replace the motor before further load cycles.",
  },
  {
    id: "LOG-A-2211",
    source: "Maintenance log, Machine A, 12 Nov",
    machines: ["A"],
    keywords: ["vibration", "motor", "temperature", "failure"],
    text: "Machine A drive motor vibration rose 38% over 9 days; winding temperature trending 8 C above fleet average. Previous identical signature preceded a motor failure in 2023.",
  },
  {
    id: "MAN-BRG-031",
    source: "Bearing Maintenance Guide, p.31",
    machines: ["B"],
    keywords: ["bearing", "inspect", "lubrication", "noise", "vibration"],
    text: "Medium bearing wear can be monitored: inspect and re-lubricate at next planned stop. Replacement is only required if vibration continues to climb after lubrication.",
  },
  {
    id: "LOG-B-1907",
    source: "Maintenance log, Machine B, 03 Nov",
    machines: ["B"],
    keywords: ["bearing", "noise", "inspect"],
    text: "Machine B bearing noise reported by operator; lubrication done. Reading stable for 5 days after service.",
  },
  {
    id: "MAN-MOT-022",
    source: "Drive Motor Service Manual, p.22",
    machines: ["A", "C"],
    keywords: ["inspect", "insulation", "megger", "inspection", "stock", "spare"],
    text: "When no spare motor is available, run an insulation-resistance test and thermal scan every 8 operating hours and plan the swap at the first window with a spare.",
  },
  {
    id: "LOG-C-2040",
    source: "Maintenance log, Machine C, 20 Nov",
    machines: ["C"],
    keywords: ["motor", "vibration", "inspect", "temperature"],
    text: "Machine C motor shows moderate vibration increase; within tolerance but trending. Recommend inspection and re-check after 48 h.",
  },
  {
    id: "SOP-ESC-001",
    source: "Escalation SOP, p.2",
    machines: ["A", "B", "C"],
    keywords: ["escalate", "supervisor", "no technician", "manual", "review"],
    text: "If a high-risk machine cannot be repaired before predicted failure, notify the maintenance supervisor immediately and consider a controlled shutdown.",
  },
];

function loadCorpus(): ManualDoc[] {
  const candidates = [
    path.resolve(__dirname, "..", "agent_layer", "data", "manuals.json"),
    path.resolve(process.cwd(), "agent_layer", "data", "manuals.json"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, "utf-8")) as ManualDoc[];
    }
  }
  return FALLBACK_CORPUS;
}

const CORPUS = loadCorpus();

function tokens(s: string): Set<string> {
  return new Set(s.toLowerCase().match(/[a-z]+/g) ?? []);
}

export interface Citation {
  id: string;
  source: string;
  quote: string;
}

export function retrieveCitations(
  machineId: string,
  action: string,
  part: string | null = null,
  k = 2
): Citation[] {
  const query = tokens(`${action} ${part ?? ""}`);
  if (action === "escalate") {
    query.add("escalate");
    query.add("supervisor");
    query.add("manual");
  }

  const scored: { score: number; doc: ManualDoc }[] = [];
  for (const doc of CORPUS) {
    if (!doc.machines.includes(machineId)) continue;
    const docTokens = new Set([...doc.keywords, ...tokens(doc.text)]);
    let overlap = 0;
    for (const q of query) {
      if (docTokens.has(q)) overlap += 1;
    }
    let score = overlap + 0.5;
    if (doc.id.includes(`-${machineId}-`)) {
      score += 1;
    }
    scored.push({ score, doc });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, k).map(({ doc }) => ({
    id: doc.id,
    source: doc.source,
    quote: doc.text,
  }));
}

const REPORT_SYSTEM = `You write short maintenance work orders for a factory floor supervisor.
Use ONLY the facts given. Cite evidence inline as [ID]. Plain language, no jargon.
Format: one paragraph per machine starting with 'Machine X - ACTION', then one final line 'Summary:'.
If a machine is escalated, say clearly that a human must decide and why. Max 140 words total.`;

export interface EvidencePlanItem extends PlanItem {
  citations: Citation[];
}

function renderTemplate(
  items: EvidencePlanItem[],
  windows: Record<string, string>,
  metrics: PlanResponse["metrics"]
): string {
  const lines: string[] = [];
  for (const p of items) {
    const cite = p.citations.length > 0 ? ` [${p.citations[0].id}]` : "";
    const when = windows[p.window ?? ""] ?? "";
    if (p.action === "repair") {
      lines.push(
        `Machine ${p.machine_id} - REPAIR ${when}: replace the ${p.part} (${p.technician}). ${p.reason}${cite}`
      );
    } else if (p.action === "inspect") {
      const flag = p.needs_manual_inspection
        ? " Model confidence is low - manual inspection required."
        : "";
      lines.push(
        `Machine ${p.machine_id} - INSPECT ${when} (${p.technician}). ${p.reason}${flag}${cite}`
      );
    } else if (p.action === "escalate") {
      lines.push(
        `Machine ${p.machine_id} - ESCALATE: needs a supervisor decision. ${p.reason}${cite}`
      );
    } else {
      lines.push(`Machine ${p.machine_id} - DEFER: no action now. ${p.reason}${cite}`);
    }
  }
  const { plan, baseline } = metrics;
  lines.push(
    `Summary: planned downtime ${plan.downtime_min} min vs ${baseline.downtime_min} min for a risk-only list; ` +
      `${baseline.infeasible_recommendations} of the baseline's alerts could not actually be done.`
  );
  return lines.join("\n\n");
}

export async function writeWorkOrder(
  planResponse: PlanResponse,
  windows: WindowDef[]
): Promise<{ work_order: string; source: "llm" | "template"; evidence: EvidencePlanItem[] }> {
  const items: EvidencePlanItem[] = planResponse.plan.map((p) => ({
    ...p,
    citations: retrieveCitations(p.machine_id, p.action, p.part),
  }));

  const wmap: Record<string, string> = {};
  for (const w of windows) {
    wmap[w.id] = w.label;
  }

  let facts = items
    .map(
      (p) =>
        `- Machine ${p.machine_id}: action=${p.action}, window=${wmap[p.window ?? ""] ?? "n/a"}, ` +
        `part=${p.part}, technician=${p.technician}, reason=${p.reason}, ` +
        `low_confidence=${p.needs_manual_inspection}, evidence=` +
        p.citations.map((c) => `[${c.id}] ${c.quote}`).join(" | ")
    )
    .join("\n");

  const infeasible =
    planResponse.infeasible.map((i) => `- ${i.machine_id}: ${i.reason}`).join("\n") || "none";
  facts += `\nInfeasible: ${infeasible}\nMetrics plan=${JSON.stringify(planResponse.metrics.plan)} baseline=${JSON.stringify(planResponse.metrics.baseline)}`;

  const llmText = await askLLM(REPORT_SYSTEM, facts, 500);
  if (llmText) {
    return { work_order: llmText.trim(), source: "llm", evidence: items };
  }
  return { work_order: renderTemplate(items, wmap, planResponse.metrics).trim(), source: "template", evidence: items };
}

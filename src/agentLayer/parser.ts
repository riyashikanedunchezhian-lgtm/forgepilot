import type { ResourcesData, TechnicianData, WindowData } from "../demoData.js";
import * as llm from "./llm.js";

const SYSTEM = `You convert a factory maintenance supervisor's note into JSON.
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

export interface ParsedResources {
  parts: Record<string, number>;
  technicians: TechnicianData[];
}

export interface ParseResult {
  parsed: ParsedResources;
  source: "llm" | "rules";
}

function windowIds(windows: WindowData[]): string[] {
  return windows.map((w) => w.id);
}

function windowsFromText(text: string, windows: WindowData[]): string[] {
  const t = text.toLowerCase();
  const ids = windowIds(windows);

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

export function ruleParse(text: string, windows: Array<{ id: string; label: string }>): ParsedResources {
  const normalizedWindows = windows as WindowData[];
  const parts: Record<string, number> = {};
  const lower = text.toLowerCase();

  const qtyRegex = /\b(no|zero|one|two|three|four|five|a|an|\d+)\s+(?:spare\s+)?([a-z]+?)s?\b/g;
  for (const m of lower.matchAll(qtyRegex)) {
    const qtyRaw = m[1];
    const name = m[2];
    if (KNOWN_PARTS.includes(name)) {
      parts[name] = /^\d+$/.test(qtyRaw) ? Number.parseInt(qtyRaw, 10) : NUM_WORDS[qtyRaw];
    }
  }

  const outOfRegex = /\bout of ([a-z]+?)s?\b/g;
  for (const m of lower.matchAll(outOfRegex)) {
    const name = m[1];
    if (KNOWN_PARTS.includes(name)) {
      parts[name] = 0;
    }
  }

  const technicians: TechnicianData[] = [];
  const clauses = text.split(/[.;\n]|,(?=\s*[A-Z])/);
  for (const clause of clauses) {
    const nm = clause.match(
      /\b([A-Z][a-z]{2,})\b(?=\s+(?:is|can|will|free|available|off|on|works?))/,
    );
    if (nm && !["no", "tomorrow", "today", "sunday"].includes(nm[1].toLowerCase())) {
      technicians.push({
        name: nm[1],
        free_windows: windowsFromText(clause, normalizedWindows),
      });
    }
  }

  return { parts, technicians };
}

function extractJson(raw: string): Record<string, unknown> | null {
  if (!raw) {
    return null;
  }
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) {
    return null;
  }
  try {
    const data = JSON.parse(m[0]) as Record<string, unknown>;
    const partsValid =
      data.parts === undefined ||
      (typeof data.parts === "object" && data.parts !== null && !Array.isArray(data.parts));
    const techsValid =
      data.technicians === undefined || Array.isArray(data.technicians);
    if (!partsValid || !techsValid) {
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

function clean(data: Record<string, unknown>, windows: WindowData[]): ParsedResources {
  const valid = new Set(windowIds(windows));
  const rawParts = (data.parts ?? {}) as Record<string, unknown>;
  const parts: Record<string, number> = {};
  for (const [k, v] of Object.entries(rawParts)) {
    const keyLower = String(k).toLowerCase();
    const normKey = keyLower.endsWith("s") ? keyLower.replace(/s+$/, "") : keyLower;
    const num = Number(v);
    if (Number.isNaN(num)) {
      throw new Error(`Invalid part count for ${k}`);
    }
    parts[normKey] = Math.max(0, Math.trunc(num));
  }

  const rawTechs = (data.technicians ?? []) as Array<Record<string, unknown>>;
  const technicians: TechnicianData[] = [];
  for (const t of rawTechs) {
    if (!t || typeof t !== "object" || !t.name) {
      continue;
    }
    const freeWindows = Array.isArray(t.free_windows)
      ? t.free_windows.filter((w): w is string => typeof w === "string" && valid.has(w))
      : [];
    technicians.push({
      name: String(t.name),
      free_windows: freeWindows,
    });
  }

  return { parts, technicians };
}

export async function parseText(text: string, windows: WindowData[]): Promise<ParseResult> {
  const legend = windows.map((w) => `${w.id}=${w.label}`).join(", ");
  const raw = await llm.ask(SYSTEM, `WINDOWS: ${legend}\nInput: ${text}\nOutput:`, 400);
  const data = raw ? extractJson(raw) : null;
  if (data !== null) {
    try {
      return { parsed: clean(data, windows), source: "llm" };
    } catch {
      // fall through to deterministic rule parser
    }
  }
  return {
    parsed: clean(ruleParse(text, windows) as unknown as Record<string, unknown>, windows),
    source: "rules",
  };
}

export function applyToResources(
  resources: ResourcesData,
  parsed: ParsedResources,
): ResourcesData {
  const out = structuredClone(resources);
  out.parts = { ...(out.parts ?? {}), ...(parsed.parts ?? {}) };
  if (parsed.technicians && parsed.technicians.length > 0) {
    out.technicians = parsed.technicians;
  }
  return out;
}

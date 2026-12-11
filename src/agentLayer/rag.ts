import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface ManualEntry {
  id: string;
  source: string;
  machines: string[];
  keywords: string[];
  text: string;
}

export interface Citation {
  id: string;
  source: string;
  quote: string;
}

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const RELATIVE_CORPUS_PATH = path.resolve(MODULE_DIR, "..", "..", "data", "manuals.json");
const CWD_CORPUS_PATH = path.resolve(process.cwd(), "data", "manuals.json");
const CORPUS_PATH = fs.existsSync(RELATIVE_CORPUS_PATH) ? RELATIVE_CORPUS_PATH : CWD_CORPUS_PATH;
const CORPUS: ManualEntry[] = JSON.parse(fs.readFileSync(CORPUS_PATH, "utf-8"));

function tokens(s: string): Set<string> {
  return new Set(s.toLowerCase().match(/[a-z]+/g) ?? []);
}

export function retrieveCitations(
  machineId: string,
  action: string,
  part: string | null = null,
  k = 2,
): Citation[] {
  const query = tokens(`${action} ${part ?? ""}`);
  if (action === "escalate") {
    query.add("escalate");
    query.add("supervisor");
    query.add("manual");
  }

  const scored: Array<{ score: number; doc: ManualEntry }> = [];
  for (const doc of CORPUS) {
    if (!doc.machines.includes(machineId)) {
      continue;
    }
    const docTokens = new Set([...doc.keywords, ...tokens(doc.text)]);
    let overlap = 0;
    for (const q of query) {
      if (docTokens.has(q)) {
        overlap += 1;
      }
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

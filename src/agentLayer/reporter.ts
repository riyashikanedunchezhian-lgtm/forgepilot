import type { WindowData } from "../demoData.js";
import type { PlanItemData, PlanResponseData, ScenarioMetricsData } from "../fallback.js";
import * as llm from "./llm.js";
import { type Citation, retrieveCitations } from "./rag.js";

const SYSTEM = `You write short maintenance work orders for a factory floor supervisor.
Use ONLY the facts given. Cite evidence inline as [ID]. Plain language, no jargon.
Format: one paragraph per machine starting with 'Machine X - ACTION', then one final line 'Summary:'.
If a machine is escalated, say clearly that a human must decide and why. Max 140 words total.`;

export interface PlanItemWithCitations extends PlanItemData {
  citations: Citation[];
}

export interface WorkOrderResult {
  work_order: string;
  source: "llm" | "template";
  evidence: PlanItemWithCitations[];
}

export function attachEvidence(planItems: PlanItemData[]): PlanItemWithCitations[] {
  return planItems.map((p) => ({
    ...p,
    citations: retrieveCitations(p.machine_id, p.action, p.part),
  }));
}

function renderTemplate(
  items: PlanItemWithCitations[],
  windows: Record<string, string>,
  metrics: { plan: ScenarioMetricsData; baseline: ScenarioMetricsData },
): string {
  const lines: string[] = [];
  for (const p of items) {
    const cite = p.citations.length > 0 ? ` [${p.citations[0].id}]` : "";
    const when = windows[p.window ?? ""] ?? "";
    if (p.action === "repair") {
      lines.push(
        `Machine ${p.machine_id} - REPAIR ${when}: replace the ${p.part} (${p.technician}). ${p.reason}${cite}`,
      );
    } else if (p.action === "inspect") {
      const flag = p.needs_manual_inspection
        ? " Model confidence is low - manual inspection required."
        : "";
      lines.push(
        `Machine ${p.machine_id} - INSPECT ${when} (${p.technician}). ${p.reason}${flag}${cite}`,
      );
    } else if (p.action === "escalate") {
      lines.push(
        `Machine ${p.machine_id} - ESCALATE: needs a supervisor decision. ${p.reason}${cite}`,
      );
    } else {
      lines.push(`Machine ${p.machine_id} - DEFER: no action now. ${p.reason}${cite}`);
    }
  }
  const { plan, baseline } = metrics;
  lines.push(
    `Summary: planned downtime ${plan.downtime_min} min vs ${baseline.downtime_min} min for a risk-only list; ` +
      `${baseline.infeasible_recommendations} of the baseline's alerts could not actually be done.`,
  );
  return lines.join("\n\n");
}

export async function writeWorkOrder(
  planResponse: PlanResponseData,
  windows: WindowData[],
): Promise<WorkOrderResult> {
  const items = attachEvidence(planResponse.plan);
  const wmap: Record<string, string> = {};
  for (const w of windows) {
    wmap[w.id] = w.label;
  }

  const factsLines = items.map((p) => {
    const evidenceStr = p.citations.map((c) => `[${c.id}] ${c.quote}`).join(" | ");
    return (
      `- Machine ${p.machine_id}: action=${p.action}, window=${wmap[p.window ?? ""] ?? "n/a"}, ` +
      `part=${p.part}, technician=${p.technician}, reason=${p.reason}, ` +
      `low_confidence=${p.needs_manual_inspection}, evidence=${evidenceStr}`
    );
  });

  const infeasibleStr =
    planResponse.infeasible.map((i) => `- ${i.machine_id}: ${i.reason}`).join("\n") || "none";
  const m = planResponse.metrics;
  const facts =
    factsLines.join("\n") +
    `\nInfeasible: ${infeasibleStr}\nMetrics plan=${JSON.stringify(m.plan)} baseline=${JSON.stringify(m.baseline)}`;

  let text = await llm.ask(SYSTEM, facts, 500);
  let source: "llm" | "template" = "llm";
  if (!text) {
    text = renderTemplate(items, wmap, m);
    source = "template";
  }

  return {
    work_order: text.trim(),
    source,
    evidence: items,
  };
}

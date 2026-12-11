import type { MLOutputItemData, ResourcesData } from "./demoData.js";
import {
  DEFER_MAX_RISK,
  LOW_CONF,
  type PlanAction,
  type PlanResponseData,
  type RawPlanEntry,
  finalizeResponse,
  getUsableWindows,
  inspectAllowed,
  solveFallback,
} from "./fallback.js";

const K = 1000;
const MAX_SEARCH_NODES = 500_000;

interface Option {
  action: PlanAction;
  window: string | null;
  part: string | null;
  durationMin: number;
  cost: number;
}

/**
 * Exact combinatorial CP-SAT-equivalent branch-and-bound solver in pure TypeScript.
 * Minimizes total cost subject to window capacity and spare-parts stock constraints.
 * Falls back to greedy heuristic on error or solver exhaustion.
 */
export function solveOptimizer(
  mlOutput: MLOutputItemData[],
  resources: ResourcesData,
): PlanResponseData {
  try {
    const machinesRes = resources.machines ?? {};
    const partsStock = resources.parts ?? {};
    const usableWindows = getUsableWindows(resources);

    const machineIds: string[] = [];
    const machineOptions: Option[][] = [];

    for (const item of mlOutput) {
      const mId = item.machine_id;
      const risk = item.risk_score;
      const rul = item.rul_hours;
      const conf = item.confidence;
      const mRes = machinesRes[mId];
      if (!mRes) {
        throw new Error(`Missing machine resource for ${mId}`);
      }
      const crit = Math.trunc(mRes.criticality);
      const repairMin = Math.trunc(mRes.repair_min);
      const inspectMin = Math.trunc(mRes.inspect_min);
      const part = mRes.part;
      const stock = Math.trunc(partsStock[part] ?? 0);

      const opts: Option[] = [];
      for (const w of usableWindows) {
        const wId = w.id;
        const delayH = w.delay_h;
        const downtimeRate = Math.trunc(w.downtime_rate);

        if (stock > 0 && delayH <= rul) {
          const cost =
            Math.trunc(repairMin * downtimeRate) + Math.trunc((delayH * risk * crit * K) / 10);
          opts.push({
            action: "repair",
            window: wId,
            part,
            durationMin: repairMin,
            cost,
          });
        }

        if (inspectAllowed(risk, conf) && delayH <= rul) {
          const cost =
            Math.trunc(inspectMin * downtimeRate) +
            Math.trunc((delayH * risk * 0.5 * crit * K) / 10) +
            Math.trunc(risk * 0.5 * crit * K);
          opts.push({
            action: "inspect",
            window: wId,
            part: null,
            durationMin: inspectMin,
            cost,
          });
        }
      }

      const deferAllowed = risk < DEFER_MAX_RISK && conf >= LOW_CONF;
      const baseDeferCost = Math.trunc(risk * crit * K);
      const deferCost = deferAllowed ? baseDeferCost : 20 * baseDeferCost;
      const reportedAction: PlanAction = deferAllowed ? "defer" : "escalate";
      opts.push({
        action: reportedAction,
        window: null,
        part: null,
        durationMin: 0,
        cost: deferCost,
      });

      opts.sort((a, b) => a.cost - b.cost);
      machineIds.push(mId);
      machineOptions.push(opts);
    }

    const n = machineIds.length;
    const minSuffixCost = new Array<number>(n + 1).fill(0);
    for (let i = n - 1; i >= 0; i--) {
      minSuffixCost[i] = minSuffixCost[i + 1] + machineOptions[i][0].cost;
    }

    const windowCap = new Map<string, number>();
    for (const w of usableWindows) {
      windowCap.set(w.id, Math.trunc(w.capacity_min));
    }

    const partRem = new Map<string, number>();
    for (const [partName, stock] of Object.entries(partsStock)) {
      partRem.set(partName, Math.trunc(stock));
    }

    let bestCost = Number.POSITIVE_INFINITY;
    let bestChoice: Option[] | null = null;
    const currentChoice = new Array<Option>(n);
    let nodesVisited = 0;
    let aborted = false;

    function dfs(idx: number, currentCost: number): void {
      if (aborted) {
        return;
      }
      if (nodesVisited >= MAX_SEARCH_NODES) {
        aborted = true;
        return;
      }
      nodesVisited += 1;

      if (currentCost + minSuffixCost[idx] >= bestCost) {
        return;
      }

      if (idx === n) {
        bestCost = currentCost;
        bestChoice = [...currentChoice];
        return;
      }

      const opts = machineOptions[idx];
      for (const opt of opts) {
        if (aborted || currentCost + opt.cost + minSuffixCost[idx + 1] >= bestCost) {
          break; // opts are sorted by cost ascending
        }

        if (opt.window !== null && opt.durationMin > 0) {
          const remCap = windowCap.get(opt.window) ?? 0;
          if (opt.durationMin > remCap) {
            continue;
          }
        }

        if (opt.part !== null) {
          const remStock = partRem.get(opt.part) ?? 0;
          if (remStock < 1) {
            continue;
          }
        }

        if (opt.window !== null && opt.durationMin > 0) {
          windowCap.set(opt.window, (windowCap.get(opt.window) ?? 0) - opt.durationMin);
        }
        if (opt.part !== null) {
          partRem.set(opt.part, (partRem.get(opt.part) ?? 0) - 1);
        }

        currentChoice[idx] = opt;
        dfs(idx + 1, currentCost + opt.cost);

        if (opt.window !== null && opt.durationMin > 0) {
          windowCap.set(opt.window, (windowCap.get(opt.window) ?? 0) + opt.durationMin);
        }
        if (opt.part !== null) {
          partRem.set(opt.part, (partRem.get(opt.part) ?? 0) + 1);
        }
      }
    }

    dfs(0, 0);

    if (aborted || !bestChoice) {
      return solveFallback(mlOutput, resources);
    }

    const chosen: Option[] = bestChoice;
    const rawPlan: RawPlanEntry[] = machineIds.map((mId, i) => ({
      machine_id: mId,
      action: chosen[i].action,
      window: chosen[i].window,
      part: chosen[i].part,
    }));

    return finalizeResponse("OPTIMAL", mlOutput, resources, rawPlan);
  } catch {
    return solveFallback(mlOutput, resources);
  }
}

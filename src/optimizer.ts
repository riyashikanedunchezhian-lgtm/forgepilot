import {
  DEFER_MAX_RISK,
  fallbackSolve,
  finalizeResponse,
  getUsableWindows,
  inspectAllowed,
  LOW_CONF,
} from "./fallback";
import { MLOutputItem, PlanAction, PlanResponse, RawPlanItem, Resources } from "./types";

export const K = 1000;

interface Option {
  action: PlanAction;
  window: string | null;
  part: string | null;
  duration: number;
  cost: number;
}

export function solve(mlOutput: MLOutputItem[], resources: Resources): PlanResponse {
  try {
    const machinesRes = resources.machines;
    const partsStock = resources.parts;
    const usableWindows = getUsableWindows(resources);

    const machineOptions: { machineId: string; options: Option[] }[] = [];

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

        if (stock > 0 && delayH <= rul && repairMin <= Math.trunc(w.capacity_min)) {
          const cost =
            Math.trunc(repairMin * downtimeRate) + Math.trunc((delayH * risk * crit * K) / 10);
          opts.push({ action: "repair", window: wId, part, duration: repairMin, cost });
        }

        if (inspectAllowed(risk, conf) && delayH <= rul && inspectMin <= Math.trunc(w.capacity_min)) {
          const cost =
            Math.trunc(inspectMin * downtimeRate) +
            Math.trunc((delayH * risk * 0.5 * crit * K) / 10) +
            Math.trunc(risk * 0.5 * crit * K);
          opts.push({ action: "inspect", window: wId, part: null, duration: inspectMin, cost });
        }
      }

      const deferAllowed = risk < DEFER_MAX_RISK && conf >= LOW_CONF;
      const baseDeferCost = Math.trunc(risk * crit * K);
      const deferCost = deferAllowed ? baseDeferCost : 20 * baseDeferCost;
      opts.push({
        action: deferAllowed ? "defer" : "escalate",
        window: null,
        part: null,
        duration: 0,
        cost: deferCost,
      });

      opts.sort((a, b) => a.cost - b.cost);
      machineOptions.push({ machineId: mId, options: opts });
    }

    const n = machineOptions.length;
    const minSuffix = new Array<number>(n + 1).fill(0);
    for (let i = n - 1; i >= 0; i -= 1) {
      minSuffix[i] = minSuffix[i + 1] + machineOptions[i].options[0].cost;
    }

    const remCap: Record<string, number> = {};
    for (const w of usableWindows) {
      remCap[w.id] = Math.trunc(w.capacity_min);
    }
    const remParts: Record<string, number> = {};
    for (const [k, v] of Object.entries(partsStock)) {
      remParts[k] = Math.trunc(v);
    }

    let bestCost = Number.POSITIVE_INFINITY;
    let bestSelection: Option[] | null = null;
    const currentSelection: Option[] = new Array(n);
    let nodesVisited = 0;
    const MAX_NODES = 250_000;

    function search(idx: number, accCost: number): void {
      if (nodesVisited > MAX_NODES) return;
      nodesVisited += 1;

      if (accCost + minSuffix[idx] >= bestCost) {
        return;
      }

      if (idx === n) {
        bestCost = accCost;
        bestSelection = [...currentSelection];
        return;
      }

      const opts = machineOptions[idx].options;
      for (const opt of opts) {
        if (opt.window !== null && remCap[opt.window] < opt.duration) {
          continue;
        }
        if (opt.part !== null && (remParts[opt.part] ?? 0) < 1) {
          continue;
        }

        if (opt.window !== null) remCap[opt.window] -= opt.duration;
        if (opt.part !== null) remParts[opt.part] -= 1;
        currentSelection[idx] = opt;

        search(idx + 1, accCost + opt.cost);

        if (opt.window !== null) remCap[opt.window] += opt.duration;
        if (opt.part !== null) remParts[opt.part] += 1;
      }
    }

    search(0, 0);

    if (!bestSelection || nodesVisited > MAX_NODES) {
      return fallbackSolve(mlOutput, resources);
    }

    const chosen: Option[] = bestSelection;
    const rawPlan: RawPlanItem[] = machineOptions.map((entry, idx) => ({
      machine_id: entry.machineId,
      action: chosen[idx].action,
      window: chosen[idx].window,
      part: chosen[idx].part,
    }));

    return finalizeResponse("OPTIMAL", mlOutput, resources, rawPlan);
  } catch {
    return fallbackSolve(mlOutput, resources);
  }
}

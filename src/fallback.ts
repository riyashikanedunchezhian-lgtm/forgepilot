import type {
  MLOutputItemData,
  MachineResourceData,
  ResourcesData,
  WindowData,
} from "./demoData.js";

export const DEFER_MAX_RISK = 0.5;
export const INSPECT_MAX_RISK = 0.8;
export const LOW_CONF = 0.6;

export type PlanAction = "repair" | "inspect" | "defer" | "escalate";

export interface RawPlanEntry {
  machine_id: string;
  action: PlanAction;
  window: string | null;
  part: string | null;
}

export interface PlanItemData extends RawPlanEntry {
  technician: string | null;
  reason: string;
  needs_manual_inspection: boolean;
}

export interface InfeasibleItemData {
  machine_id: string;
  attempted: string;
  reason: string;
}

export interface ScenarioMetricsData {
  downtime_min: number;
  unplanned_high_risk: number;
  infeasible_recommendations: number;
  residual_risk: number;
}

export interface PlanResponseData {
  status: "OPTIMAL" | "FALLBACK";
  baseline: string[];
  plan: PlanItemData[];
  infeasible: InfeasibleItemData[];
  metrics: {
    plan: ScenarioMetricsData;
    baseline: ScenarioMetricsData;
  };
}

export function computeBaseline(mlOutput: MLOutputItemData[]): string[] {
  return [...mlOutput]
    .sort((a, b) => b.risk_score - a.risk_score)
    .map((item) => item.machine_id);
}

export function getUsableWindows(resources: ResourcesData): WindowData[] {
  const freeIds = new Set<string>();
  for (const tech of resources.technicians ?? []) {
    for (const winId of tech.free_windows ?? []) {
      freeIds.add(winId);
    }
  }
  return (resources.windows ?? []).filter((w) => freeIds.has(w.id));
}

export function inspectAllowed(riskScore: number, confidence: number): boolean {
  return riskScore < INSPECT_MAX_RISK || confidence < LOW_CONF;
}

export function assignTechnician(
  windowId: string | null | undefined,
  resources: ResourcesData,
): string | null {
  if (!windowId) {
    return null;
  }
  for (const tech of resources.technicians ?? []) {
    if ((tech.free_windows ?? []).includes(windowId)) {
      return tech.name;
    }
  }
  return null;
}

export function buildInfeasible(
  mlOutput: MLOutputItemData[],
  resources: ResourcesData,
  plan: RawPlanEntry[],
): InfeasibleItemData[] {
  const machinesRes = resources.machines ?? {};
  const partsStock = resources.parts ?? {};
  const usableWindows = getUsableWindows(resources);
  const planById = new Map<string, RawPlanEntry>(plan.map((e) => [e.machine_id, e]));

  const windowUsed: Record<string, number> = {};
  for (const w of usableWindows) {
    windowUsed[w.id] = 0;
  }
  const partAllocations: Record<string, string[]> = {};

  for (const entry of plan) {
    const mId = entry.machine_id;
    const action = entry.action;
    const winId = entry.window;
    const mRes = machinesRes[mId];
    if (action === "repair" && winId && winId in windowUsed) {
      windowUsed[winId] += Math.trunc(mRes.repair_min);
      const partName = entry.part || mRes.part;
      if (!partAllocations[partName]) {
        partAllocations[partName] = [];
      }
      partAllocations[partName].push(mId);
    } else if (action === "inspect" && winId && winId in windowUsed) {
      windowUsed[winId] += Math.trunc(mRes.inspect_min);
    }
  }

  const infeasible: InfeasibleItemData[] = [];
  for (const item of mlOutput) {
    const mId = item.machine_id;
    const entry = planById.get(mId);
    if (!entry || entry.action === "repair") {
      continue;
    }

    const mRes = machinesRes[mId];
    const part = mRes.part;
    const stock = Math.trunc(partsStock[part] ?? 0);
    const repairMin = Math.trunc(mRes.repair_min);
    const rul = item.rul_hours;

    if (stock <= 0) {
      infeasible.push({
        machine_id: mId,
        attempted: "repair",
        reason: `no spare ${part} in stock`,
      });
      continue;
    }

    const allocatedOthers = (partAllocations[part] ?? []).filter((mid) => mid !== mId);
    if (allocatedOthers.length >= stock) {
      const machinesStr = allocatedOthers.join(", ");
      infeasible.push({
        machine_id: mId,
        attempted: "repair",
        reason: `only ${stock} ${part} in stock, allocated to Machine ${machinesStr}`,
      });
      continue;
    }

    const ownWin = entry.window;
    const ownDur = entry.action === "inspect" ? Math.trunc(mRes.inspect_min) : 0;
    const hasFeasibleWindow = usableWindows.some(
      (w) =>
        w.delay_h <= rul &&
        windowUsed[w.id] - (w.id === ownWin ? ownDur : 0) + repairMin <=
          Math.trunc(w.capacity_min),
    );
    if (!hasFeasibleWindow) {
      infeasible.push({
        machine_id: mId,
        attempted: "repair",
        reason: "no feasible technician/window before predicted failure",
      });
    }
  }

  return infeasible;
}

export function buildReason(
  item: MLOutputItemData,
  mRes: MachineResourceData,
  entry: RawPlanEntry,
  infeasibleById: Record<string, string>,
): string {
  if (item.confidence < LOW_CONF) {
    return "Low model confidence, manual inspection recommended.";
  }

  const mId = item.machine_id;
  const risk = item.risk_score;
  const rul = item.rul_hours;
  const rulStr = Number.isInteger(rul) ? `${Math.trunc(rul)}h` : `${rul}h`;
  const action = entry.action;
  const winId = entry.window;
  const part = mRes.part;
  const infReason = infeasibleById[mId];

  if (action === "repair") {
    const severity = risk >= INSPECT_MAX_RISK ? "critical" : "elevated";
    return `Repair: risk ${risk.toFixed(2)} ${severity}, ${part} in stock, fits ${winId} within ${rulStr} RUL.`;
  }

  if (action === "inspect") {
    if (infReason) {
      const marker = "allocated to Machine ";
      const idx = infReason.indexOf(marker);
      if (idx !== -1) {
        const allocMachines = infReason.slice(idx + marker.length);
        return `Inspect: risk ${risk.toFixed(2)}, ${part} allocated to Machine ${allocMachines}.`;
      }
      return `Inspect: risk ${risk.toFixed(2)}, ${infReason}.`;
    }
    return `Inspect: risk ${risk.toFixed(2)}, fits ${winId} within ${rulStr} RUL.`;
  }

  if (action === "escalate") {
    if (infReason === "no feasible technician/window before predicted failure") {
      return "Escalate: no technician window before predicted failure.";
    }
    if (infReason) {
      return `Escalate: ${infReason}.`;
    }
    return `Escalate: risk ${risk.toFixed(2)}, manual review required.`;
  }

  return `Defer: risk ${risk.toFixed(2)} below threshold with ${item.confidence.toFixed(2)} confidence.`;
}

export function computeMetrics(
  mlOutput: MLOutputItemData[],
  resources: ResourcesData,
  plan: RawPlanEntry[],
): { plan: ScenarioMetricsData; baseline: ScenarioMetricsData } {
  const machinesRes = resources.machines ?? {};
  const mlById = new Map<string, MLOutputItemData>(mlOutput.map((i) => [i.machine_id, i]));

  let planDowntime = 0;
  let planUnplannedHighRisk = 0;
  let planResidualRisk = 0.0;

  for (const entry of plan) {
    const mId = entry.machine_id;
    const mRes = machinesRes[mId];
    const risk = mlById.get(mId)!.risk_score;
    const action = entry.action;
    if (action === "repair") {
      planDowntime += Math.trunc(mRes.repair_min);
    } else if (action === "inspect") {
      planDowntime += Math.trunc(mRes.inspect_min);
      planResidualRisk += 0.5 * risk;
    } else {
      planResidualRisk += risk;
      if (risk >= DEFER_MAX_RISK) {
        planUnplannedHighRisk += 1;
      }
    }
  }

  const remParts: Record<string, number> = {};
  for (const [k, v] of Object.entries(resources.parts ?? {})) {
    remParts[k] = Math.trunc(v);
  }
  const usableWins = [...getUsableWindows(resources)].sort((a, b) => a.delay_h - b.delay_h);
  const remCap: Record<string, number> = {};
  for (const w of usableWins) {
    remCap[w.id] = Math.trunc(w.capacity_min);
  }
  const ordered = [...mlOutput].sort((a, b) => b.risk_score - a.risk_score);

  let baseDowntime = 0;
  let baseUnplannedHighRisk = 0;
  let baseInfeasible = 0;
  let baseResidualRisk = 0.0;

  for (const item of ordered) {
    const mId = item.machine_id;
    const mRes = machinesRes[mId];
    const repairMin = Math.trunc(mRes.repair_min);
    const part = mRes.part;
    const risk = item.risk_score;

    let feasible = false;
    if ((remParts[part] ?? 0) > 0) {
      for (const w of usableWins) {
        const wId = w.id;
        if (w.delay_h <= item.rul_hours && remCap[wId] >= repairMin) {
          remParts[part] -= 1;
          remCap[wId] -= repairMin;
          baseDowntime += repairMin;
          feasible = true;
          break;
        }
      }
    }

    if (!feasible) {
      baseUnplannedHighRisk += 1;
      baseInfeasible += 1;
      baseResidualRisk += risk;
    }
  }

  return {
    plan: {
      downtime_min: planDowntime,
      unplanned_high_risk: planUnplannedHighRisk,
      infeasible_recommendations: 0,
      residual_risk: Math.round(planResidualRisk * 10000) / 10000,
    },
    baseline: {
      downtime_min: baseDowntime,
      unplanned_high_risk: baseUnplannedHighRisk,
      infeasible_recommendations: baseInfeasible,
      residual_risk: Math.round(baseResidualRisk * 10000) / 10000,
    },
  };
}

export function finalizeResponse(
  status: "OPTIMAL" | "FALLBACK",
  mlOutput: MLOutputItemData[],
  resources: ResourcesData,
  rawPlan: RawPlanEntry[],
): PlanResponseData {
  const machinesRes = resources.machines ?? {};
  const mlById = new Map<string, MLOutputItemData>(mlOutput.map((i) => [i.machine_id, i]));
  const infeasible = buildInfeasible(mlOutput, resources, rawPlan);
  const infeasibleById: Record<string, string> = {};
  for (const entry of infeasible) {
    infeasibleById[entry.machine_id] = entry.reason;
  }

  const enrichedPlan: PlanItemData[] = rawPlan.map((entry) => {
    const mId = entry.machine_id;
    const item = mlById.get(mId)!;
    const mRes = machinesRes[mId];
    const winId = entry.window ?? null;
    return {
      machine_id: mId,
      action: entry.action,
      window: winId,
      part: entry.part ?? null,
      technician: assignTechnician(winId, resources),
      reason: buildReason(item, mRes, entry, infeasibleById),
      needs_manual_inspection: item.confidence < LOW_CONF,
    };
  });

  return {
    status,
    baseline: computeBaseline(mlOutput),
    plan: enrichedPlan,
    infeasible,
    metrics: computeMetrics(mlOutput, resources, enrichedPlan),
  };
}

export function solveFallback(
  mlOutput: MLOutputItemData[],
  resources: ResourcesData,
): PlanResponseData {
  const machinesRes = resources.machines ?? {};
  const remainingParts: Record<string, number> = {};
  for (const [k, v] of Object.entries(resources.parts ?? {})) {
    remainingParts[k] = Math.trunc(v);
  }
  const usableWindows = [...getUsableWindows(resources)].sort((a, b) => a.delay_h - b.delay_h);
  const remainingCap: Record<string, number> = {};
  for (const w of usableWindows) {
    remainingCap[w.id] = Math.trunc(w.capacity_min);
  }

  const prioritized = [...mlOutput].sort(
    (a, b) =>
      b.risk_score * machinesRes[b.machine_id].criticality -
      a.risk_score * machinesRes[a.machine_id].criticality,
  );

  const planById: Record<string, RawPlanEntry> = {};
  for (const item of prioritized) {
    const mId = item.machine_id;
    const risk = item.risk_score;
    const rul = item.rul_hours;
    const conf = item.confidence;
    const mRes = machinesRes[mId];
    const repairMin = Math.trunc(mRes.repair_min);
    const inspectMin = Math.trunc(mRes.inspect_min);
    const part = mRes.part;

    let assigned = false;
    if ((remainingParts[part] ?? 0) > 0) {
      for (const w of usableWindows) {
        const wId = w.id;
        if (w.delay_h <= rul && remainingCap[wId] >= repairMin) {
          planById[mId] = {
            machine_id: mId,
            action: "repair",
            window: wId,
            part,
          };
          remainingParts[part] -= 1;
          remainingCap[wId] -= repairMin;
          assigned = true;
          break;
        }
      }
    }

    if (!assigned && inspectAllowed(risk, conf)) {
      for (const w of usableWindows) {
        const wId = w.id;
        if (w.delay_h <= rul && remainingCap[wId] >= inspectMin) {
          planById[mId] = {
            machine_id: mId,
            action: "inspect",
            window: wId,
            part: null,
          };
          remainingCap[wId] -= inspectMin;
          assigned = true;
          break;
        }
      }
    }

    if (!assigned) {
      planById[mId] = {
        machine_id: mId,
        action: "escalate",
        window: null,
        part: null,
      };
    }
  }

  const rawPlan = mlOutput.map((item) => planById[item.machine_id]);
  return finalizeResponse("FALLBACK", mlOutput, resources, rawPlan);
}

import {
  InfeasibleItem,
  MachineResource,
  MLOutputItem,
  PlanItem,
  PlanResponse,
  RawPlanItem,
  Resources,
  WindowDef,
} from "./types";

export const DEFER_MAX_RISK = 0.5;
export const INSPECT_MAX_RISK = 0.8;
export const LOW_CONF = 0.6;

export function computeBaseline(mlOutput: MLOutputItem[]): string[] {
  return [...mlOutput]
    .sort((a, b) => b.risk_score - a.risk_score)
    .map((item) => item.machine_id);
}

export function getUsableWindows(resources: Resources): WindowDef[] {
  const freeIds = new Set<string>();
  for (const tech of resources.technicians) {
    for (const winId of tech.free_windows) {
      freeIds.add(winId);
    }
  }
  return resources.windows.filter((w) => freeIds.has(w.id));
}

export function inspectAllowed(riskScore: number, confidence: number): boolean {
  return riskScore < INSPECT_MAX_RISK || confidence < LOW_CONF;
}

export function assignTechnician(
  windowId: string | null,
  resources: Resources
): string | null {
  if (!windowId) return null;
  const tech = resources.technicians.find((t) => t.free_windows.includes(windowId));
  return tech ? tech.name : null;
}

export function buildInfeasible(
  mlOutput: MLOutputItem[],
  resources: Resources,
  plan: RawPlanItem[]
): InfeasibleItem[] {
  const machinesRes = resources.machines;
  const partsStock = resources.parts;
  const usableWindows = getUsableWindows(resources);
  const planById = new Map(plan.map((entry) => [entry.machine_id, entry]));

  const windowUsed: Record<string, number> = {};
  for (const w of usableWindows) {
    windowUsed[w.id] = 0;
  }
  const partAllocations: Record<string, string[]> = {};

  for (const entry of plan) {
    const mId = entry.machine_id;
    const mRes = machinesRes[mId];
    const winId = entry.window;
    if (entry.action === "repair" && winId && winId in windowUsed) {
      windowUsed[winId] += Math.trunc(mRes.repair_min);
      const partName = entry.part ?? mRes.part;
      if (!partAllocations[partName]) partAllocations[partName] = [];
      partAllocations[partName].push(mId);
    } else if (entry.action === "inspect" && winId && winId in windowUsed) {
      windowUsed[winId] += Math.trunc(mRes.inspect_min);
    }
  }

  const infeasible: InfeasibleItem[] = [];
  for (const item of mlOutput) {
    const mId = item.machine_id;
    const entry = planById.get(mId);
    if (!entry || entry.action === "repair") continue;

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
      infeasible.push({
        machine_id: mId,
        attempted: "repair",
        reason: `only ${stock} ${part} in stock, allocated to Machine ${allocatedOthers.join(", ")}`,
      });
      continue;
    }

    const ownWin = entry.window;
    const ownDur = entry.action === "inspect" ? Math.trunc(mRes.inspect_min) : 0;
    const hasFeasibleWindow = usableWindows.some(
      (w) =>
        w.delay_h <= rul &&
        windowUsed[w.id] - (w.id === ownWin ? ownDur : 0) + repairMin <=
          Math.trunc(w.capacity_min)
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
  item: MLOutputItem,
  mRes: MachineResource,
  entry: RawPlanItem,
  infeasibleById: Map<string, string>
): string {
  if (item.confidence < LOW_CONF) {
    return "Low model confidence, manual inspection recommended.";
  }

  const risk = item.risk_score;
  const rul = item.rul_hours;
  const rulStr = Number.isInteger(rul) ? `${rul}h` : `${rul}h`;
  const winId = entry.window;
  const part = mRes.part;
  const infReason = infeasibleById.get(item.machine_id);

  if (entry.action === "repair") {
    const severity = risk >= INSPECT_MAX_RISK ? "critical" : "elevated";
    return `Repair: risk ${risk.toFixed(2)} ${severity}, ${part} in stock, fits ${winId} within ${rulStr} RUL.`;
  }

  if (entry.action === "inspect") {
    if (infReason) {
      if (infReason.includes("allocated to Machine ")) {
        const allocMachines = infReason.split("allocated to Machine ", 2)[1];
        return `Inspect: risk ${risk.toFixed(2)}, ${part} allocated to Machine ${allocMachines}.`;
      }
      return `Inspect: risk ${risk.toFixed(2)}, ${infReason}.`;
    }
    return `Inspect: risk ${risk.toFixed(2)}, fits ${winId} within ${rulStr} RUL.`;
  }

  if (entry.action === "escalate") {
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
  mlOutput: MLOutputItem[],
  resources: Resources,
  plan: RawPlanItem[]
): PlanResponse["metrics"] {
  const machinesRes = resources.machines;
  const mlById = new Map(mlOutput.map((item) => [item.machine_id, item]));

  let planDowntime = 0;
  let planUnplannedHighRisk = 0;
  let planResidualRisk = 0;

  for (const entry of plan) {
    const mRes = machinesRes[entry.machine_id];
    const risk = mlById.get(entry.machine_id)!.risk_score;
    if (entry.action === "repair") {
      planDowntime += Math.trunc(mRes.repair_min);
    } else if (entry.action === "inspect") {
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
  for (const [k, v] of Object.entries(resources.parts)) {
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
  let baseResidualRisk = 0;

  for (const item of ordered) {
    const mRes = machinesRes[item.machine_id];
    const repairMin = Math.trunc(mRes.repair_min);
    const part = mRes.part;
    const risk = item.risk_score;

    let feasible = false;
    if ((remParts[part] ?? 0) > 0) {
      for (const w of usableWins) {
        if (w.delay_h <= item.rul_hours && remCap[w.id] >= repairMin) {
          remParts[part] -= 1;
          remCap[w.id] -= repairMin;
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
      residual_risk: Number(planResidualRisk.toFixed(4)),
    },
    baseline: {
      downtime_min: baseDowntime,
      unplanned_high_risk: baseUnplannedHighRisk,
      infeasible_recommendations: baseInfeasible,
      residual_risk: Number(baseResidualRisk.toFixed(4)),
    },
  };
}

export function finalizeResponse(
  status: "OPTIMAL" | "FALLBACK",
  mlOutput: MLOutputItem[],
  resources: Resources,
  rawPlan: RawPlanItem[]
): PlanResponse {
  const machinesRes = resources.machines;
  const mlById = new Map(mlOutput.map((item) => [item.machine_id, item]));
  const infeasible = buildInfeasible(mlOutput, resources, rawPlan);
  const infeasibleById = new Map(infeasible.map((entry) => [entry.machine_id, entry.reason]));

  const enrichedPlan: PlanItem[] = rawPlan.map((entry) => {
    const item = mlById.get(entry.machine_id)!;
    const mRes = machinesRes[entry.machine_id];
    return {
      machine_id: entry.machine_id,
      action: entry.action,
      window: entry.window,
      part: entry.part,
      technician: assignTechnician(entry.window, resources),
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

export function fallbackSolve(mlOutput: MLOutputItem[], resources: Resources): PlanResponse {
  const machinesRes = resources.machines;
  const remainingParts: Record<string, number> = {};
  for (const [k, v] of Object.entries(resources.parts)) {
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
      a.risk_score * machinesRes[a.machine_id].criticality
  );

  const planById = new Map<string, RawPlanItem>();
  for (const item of prioritized) {
    const mId = item.machine_id;
    const mRes = machinesRes[mId];
    const repairMin = Math.trunc(mRes.repair_min);
    const inspectMin = Math.trunc(mRes.inspect_min);
    const part = mRes.part;

    let assigned = false;
    if ((remainingParts[part] ?? 0) > 0) {
      for (const w of usableWindows) {
        if (w.delay_h <= item.rul_hours && remainingCap[w.id] >= repairMin) {
          planById.set(mId, {
            machine_id: mId,
            action: "repair",
            window: w.id,
            part,
          });
          remainingParts[part] -= 1;
          remainingCap[w.id] -= repairMin;
          assigned = true;
          break;
        }
      }
    }

    if (!assigned && inspectAllowed(item.risk_score, item.confidence)) {
      for (const w of usableWindows) {
        if (w.delay_h <= item.rul_hours && remainingCap[w.id] >= inspectMin) {
          planById.set(mId, {
            machine_id: mId,
            action: "inspect",
            window: w.id,
            part: null,
          });
          remainingCap[w.id] -= inspectMin;
          assigned = true;
          break;
        }
      }
    }

    if (!assigned) {
      planById.set(mId, {
        machine_id: mId,
        action: "escalate",
        window: null,
        part: null,
      });
    }
  }

  const rawPlan = mlOutput.map((item) => planById.get(item.machine_id)!);
  return finalizeResponse("FALLBACK", mlOutput, resources, rawPlan);
}

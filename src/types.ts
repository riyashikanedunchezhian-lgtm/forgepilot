import { z } from "zod";

export const MLOutputItemSchema = z.object({
  machine_id: z.string(),
  risk_score: z.number().min(0).max(1),
  rul_hours: z.number().min(0),
  confidence: z.number().min(0).max(1),
});

export const MachineResourceSchema = z.object({
  criticality: z.number().int().min(1).max(10),
  repair_min: z.number().int().min(0),
  inspect_min: z.number().int().min(0),
  part: z.string(),
});

export const TechnicianSchema = z.object({
  name: z.string(),
  free_windows: z.array(z.string()),
});

export const WindowSchema = z.object({
  id: z.string(),
  label: z.string(),
  capacity_min: z.number().int().min(0),
  delay_h: z.number().min(0),
  downtime_rate: z.number().int().min(0),
});

export const ResourcesSchema = z.object({
  machines: z.record(z.string(), MachineResourceSchema),
  parts: z.record(z.string(), z.number().int()),
  technicians: z.array(TechnicianSchema),
  windows: z.array(WindowSchema),
});

export const PlanRequestSchema = z
  .object({
    ml_output: z.array(MLOutputItemSchema),
    resources: ResourcesSchema,
  })
  .superRefine((data, ctx) => {
    const missing = data.ml_output
      .map((item) => item.machine_id)
      .filter((id) => !(id in data.resources.machines));
    if (missing.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Machine(s) missing from resources.machines: ${missing.join(", ")}`,
        path: ["ml_output"],
      });
    }
  });

export type MLOutputItem = z.infer<typeof MLOutputItemSchema>;
export type MachineResource = z.infer<typeof MachineResourceSchema>;
export type Technician = z.infer<typeof TechnicianSchema>;
export type WindowDef = z.infer<typeof WindowSchema>;
export type Resources = z.infer<typeof ResourcesSchema>;
export type PlanRequest = z.infer<typeof PlanRequestSchema>;

export type PlanAction = "repair" | "inspect" | "defer" | "escalate";

export interface RawPlanItem {
  machine_id: string;
  action: PlanAction;
  window: string | null;
  part: string | null;
}

export interface PlanItem extends RawPlanItem {
  technician: string | null;
  reason: string;
  needs_manual_inspection: boolean;
}

export interface InfeasibleItem {
  machine_id: string;
  attempted: string;
  reason: string;
}

export interface ScenarioMetrics {
  downtime_min: number;
  unplanned_high_risk: number;
  infeasible_recommendations: number;
  residual_risk: number;
}

export interface PlanResponse {
  status: "OPTIMAL" | "FALLBACK";
  baseline: string[];
  plan: PlanItem[];
  infeasible: InfeasibleItem[];
  metrics: {
    plan: ScenarioMetrics;
    baseline: ScenarioMetrics;
  };
}

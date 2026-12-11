import { z } from "zod";

export const MLOutputItemSchema = z.object({
  machine_id: z.string(),
  risk_score: z.number().min(0.0).max(1.0),
  rul_hours: z.number().min(0.0),
  confidence: z.number().min(0.0).max(1.0),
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
  delay_h: z.number().min(0.0),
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
      });
    }
  });

export const ParseInSchema = z.object({
  text: z.string(),
});

export const PipelineInSchema = z.object({
  text: z.string().default(""),
  scenario: PlanRequestSchema.nullable().optional(),
});

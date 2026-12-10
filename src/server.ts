import path from "node:path";
import cors from "cors";
import express, { Request, Response } from "express";
import { z } from "zod";
import {
  applyToResources,
  llmAvailable,
  MODEL,
  parseText,
  writeWorkOrder,
} from "./agentLayer";
import { BASE_SCENARIO, WHATIF_SCENARIOS } from "./demoData";
import { fallbackSolve } from "./fallback";
import { solve } from "./optimizer";
import { PlanRequest, PlanRequestSchema, PlanResponse } from "./types";

const ParseInSchema = z.object({
  text: z.string(),
});

const PipelineInSchema = z.object({
  text: z.string().default(""),
  scenario: PlanRequestSchema.nullable().optional(),
});

export const app = express();

app.use(cors({ origin: "*" }));
app.use(express.json());

const publicDir = path.resolve(__dirname, "..", "public");
app.use(express.static(publicDir));

export function runOptimizer(
  req: PlanRequest,
  solverFn: typeof solve = solve
): PlanResponse {
  try {
    return solverFn(req.ml_output, req.resources);
  } catch {
    return fallbackSolve(req.ml_output, req.resources);
  }
}

app.get("/health", (_req: Request, res: Response) => {
  res.json({ ok: true });
});

app.get("/demo", (_req: Request, res: Response) => {
  res.json(BASE_SCENARIO);
});

app.get("/demo/whatif", (_req: Request, res: Response) => {
  res.json(WHATIF_SCENARIOS);
});

app.post("/plan", (req: Request, res: Response) => {
  const parsed = PlanRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({
      detail: parsed.error.issues.map((issue) => ({
        loc: issue.path,
        msg: issue.message,
        type: issue.code,
      })),
    });
    return;
  }

  const result = runOptimizer(parsed.data);
  res.json(result);
});

app.get("/p3/health", (_req: Request, res: Response) => {
  res.json({ ok: true, llm: llmAvailable(), model: MODEL });
});

app.post("/parse", async (req: Request, res: Response) => {
  const body = ParseInSchema.safeParse(req.body);
  if (!body.success) {
    res.status(422).json({ detail: body.error.issues });
    return;
  }
  const result = await parseText(body.data.text, BASE_SCENARIO.resources.windows);
  res.json(result);
});

app.post("/pipeline", async (req: Request, res: Response) => {
  const body = PipelineInSchema.safeParse(req.body);
  if (!body.success) {
    res.status(422).json({ detail: body.error.issues });
    return;
  }

  const base = body.data.scenario ?? BASE_SCENARIO;
  let resources = base.resources;
  let parsed: Awaited<ReturnType<typeof parseText>> | null = null;

  if (body.data.text.trim()) {
    parsed = await parseText(body.data.text, resources.windows);
    resources = applyToResources(resources, parsed.parsed);
  }

  const planResult = runOptimizer({ ml_output: base.ml_output, resources });
  const report = await writeWorkOrder(planResult, resources.windows);
  res.json({
    parsed,
    resources_used: resources,
    plan_result: planResult,
    ...report,
  });
});

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  app.listen(port, "0.0.0.0", () => {
    console.log(`ForgePilot unified server listening on http://0.0.0.0:${port}`);
  });
}

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";

import * as llm from "./agentLayer/llm.js";
import { type ParseResult, applyToResources, parseText } from "./agentLayer/parser.js";
import { writeWorkOrder } from "./agentLayer/reporter.js";
import { BASE_SCENARIO, WHATIF_SCENARIOS } from "./demoData.js";
import { type PlanResponseData, solveFallback } from "./fallback.js";
import { ML_SCENARIOS } from "./mlOutput.js";
import { solveOptimizer } from "./optimizer.js";
import { ParseInSchema, PipelineInSchema, PlanRequestSchema } from "./schemas.js";

export const app = express();

app.use(cors());
app.use(express.json());

function solveWithFallback(
  mlOutput: typeof BASE_SCENARIO.ml_output,
  resources: typeof BASE_SCENARIO.resources,
): PlanResponseData {
  try {
    return solveOptimizer(mlOutput, resources);
  } catch {
    return solveFallback(mlOutput, resources);
  }
}

app.get("/api/info", (_req: Request, res: Response) => {
  res.json({
    ok: true,
    service: "ForgePilot AI Decision & Agent Layer",
    endpoints: [
      { method: "GET", path: "/health", description: "Decision layer health check" },
      { method: "GET", path: "/demo", description: "Base predictive-maintenance scenario" },
      { method: "GET", path: "/demo/whatif", description: "What-if scenario variants" },
      { method: "GET", path: "/scenarios", description: "ML scenario payloads (base, low_confidence, tight_rul, toy_model)" },
      { method: "POST", path: "/plan", description: "Optimize maintenance schedule from ml_output and resources" },
      { method: "GET", path: "/p3/health", description: "Agent layer & LLM availability check" },
      { method: "POST", path: "/parse", description: "Parse supervisor maintenance note into resource overrides" },
      { method: "POST", path: "/pipeline", description: "End-to-end parse -> optimize -> RAG citations -> work order" },
    ],
  });
});

app.get("/health", (_req: Request, res: Response) => {
  res.json({ ok: true });
});

app.get("/demo", (_req: Request, res: Response) => {
  res.json(BASE_SCENARIO);
});

app.get("/demo/whatif", (_req: Request, res: Response) => {
  res.json(WHATIF_SCENARIOS);
});

app.get("/scenarios", (_req: Request, res: Response) => {
  res.json(ML_SCENARIOS);
});

app.post("/plan", (req: Request, res: Response) => {
  const parsed = PlanRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({ detail: parsed.error.issues });
    return;
  }
  const { ml_output, resources } = parsed.data;
  res.json(solveWithFallback(ml_output, resources));
});

app.get("/p3/health", (_req: Request, res: Response) => {
  const status = llm.getStatus();
  res.json({
    ok: true,
    llm: status.available,
    provider: status.provider,
    model: status.model,
    quota_exhausted: status.quotaExhausted,
    notice: status.notice,
  });
});

app.post("/parse", async (req: Request, res: Response) => {
  const parsedBody = ParseInSchema.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(422).json({ detail: parsedBody.error.issues });
    return;
  }
  const result = await parseText(parsedBody.data.text, BASE_SCENARIO.resources.windows);
  const status = llm.getStatus();
  res.json({
    ...result,
    ...(status.notice ? { llm_notice: status.notice } : {}),
  });
});

app.post("/pipeline", async (req: Request, res: Response) => {
  const parsedBody = PipelineInSchema.safeParse(req.body ?? {});
  if (!parsedBody.success) {
    res.status(422).json({ detail: parsedBody.error.issues });
    return;
  }

  const base = parsedBody.data.scenario ?? BASE_SCENARIO;
  let resources = base.resources;
  let parsed: ParseResult | null = null;
  if (parsedBody.data.text.trim()) {
    parsed = await parseText(parsedBody.data.text, resources.windows);
    resources = applyToResources(resources, parsed.parsed);
  }

  const plan = solveWithFallback(base.ml_output, resources);
  const report = await writeWorkOrder(plan, resources.windows);
  const status = llm.getStatus();

  res.json({
    parsed,
    resources_used: resources,
    plan_result: plan,
    ...report,
    ...(status.notice ? { llm_notice: status.notice } : {}),
  });
});

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof SyntaxError && "body" in err) {
    res.status(400).json({ detail: "Invalid JSON payload" });
    return;
  }
  res.status(500).json({ detail: "Internal server error" });
});

async function startServer() {
  const httpServer = http.createServer(app);
  const isProd = process.env.NODE_ENV === "production";
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== "true",
        ws: { server: httpServer },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const clientDir = path.resolve(process.cwd(), "dist", "client");
    if (fs.existsSync(clientDir)) {
      app.use(express.static(clientDir));
      app.get("/{*splat}", (_req: Request, res: Response) => {
        res.sendFile(path.join(clientDir, "index.html"));
      });
    }
  }

  const PORT = Number(process.env.PORT) || 3000;
  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`ForgePilot server listening on http://0.0.0.0:${PORT}`);
  });
}

const isMainModule =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMainModule) {
  startServer().catch((err) => {
    console.error("Failed to start ForgePilot server:", err);
    process.exit(1);
  });
}

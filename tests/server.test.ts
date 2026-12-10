import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Server } from "node:http";
import { BASE_SCENARIO, LOW_CONFIDENCE, WHATIF_SCENARIOS } from "../src/demoData";
import { app, runOptimizer } from "../src/server";
import type { PlanResponse } from "../src/types";

let server: Server;
let baseUrl: string;

before(async () => {
  process.env.FORGEPILOT_OFFLINE = "1";
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (addr && typeof addr === "object") {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

function planMap(res: PlanResponse) {
  return Object.fromEntries(res.plan.map((item) => [item.machine_id, item]));
}

function infeasibleMap(res: PlanResponse) {
  return Object.fromEntries(res.infeasible.map((item) => [item.machine_id, item]));
}

test("GET /health, /demo, /demo/whatif, /p3/health, and / UI", async () => {
  const health = await fetch(`${baseUrl}/health`).then((r) => r.json());
  assert.deepEqual(health, { ok: true });

  const demo = await fetch(`${baseUrl}/demo`).then((r) => r.json());
  assert.deepEqual(demo, BASE_SCENARIO);

  const whatif = await fetch(`${baseUrl}/demo/whatif`).then((r) => r.json());
  assert.deepEqual(whatif, WHATIF_SCENARIOS);
  assert.ok("low_confidence" in whatif);

  const p3 = await fetch(`${baseUrl}/p3/health`).then((r) => r.json());
  assert.equal(p3.ok, true);
  assert.equal(p3.llm, false);

  const uiRes = await fetch(`${baseUrl}/`);
  assert.equal(uiRes.status, 200);
  const html = await uiRes.text();
  assert.ok(html.includes("ForgePilot AI"));
});

test("POST /plan base scenario matches exact CP-SAT contract and metrics", async () => {
  const res = await fetch(`${baseUrl}/plan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(BASE_SCENARIO),
  });
  assert.equal(res.status, 200);
  const data = (await res.json()) as PlanResponse;

  assert.equal(data.status, "OPTIMAL");
  assert.deepEqual(data.baseline, ["A", "C", "B"]);

  const plan = planMap(data);
  assert.equal(plan.A.action, "repair");
  assert.equal(plan.A.window, "W1");
  assert.equal(plan.A.part, "motor");
  assert.equal(plan.A.technician, "Ramesh");
  assert.equal(plan.A.needs_manual_inspection, false);

  assert.equal(plan.B.action, "inspect");
  assert.equal(plan.B.window, "W2");
  assert.equal(plan.B.part, null);
  assert.equal(plan.B.technician, "Ramesh");

  assert.equal(plan.C.action, "inspect");
  assert.equal(plan.C.window, "W1");
  assert.equal(plan.C.part, null);
  assert.equal(plan.C.technician, "Ramesh");

  const inf = infeasibleMap(data);
  assert.equal(inf.C.reason, "only 1 motor in stock, allocated to Machine A");
  assert.equal(inf.B, undefined);

  assert.deepEqual(data.metrics, {
    plan: {
      downtime_min: 180,
      unplanned_high_risk: 0,
      infeasible_recommendations: 0,
      residual_risk: 0.625,
    },
    baseline: {
      downtime_min: 210,
      unplanned_high_risk: 1,
      infeasible_recommendations: 1,
      residual_risk: 0.7,
    },
  });
});

test("POST /plan what-if scenarios and low_confidence", async () => {
  const w3 = (await fetch(`${baseUrl}/plan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(WHATIF_SCENARIOS.tech_only_w3),
  }).then((r) => r.json())) as PlanResponse;
  assert.equal(planMap(w3).A.action, "escalate");
  assert.equal(planMap(w3).B.action, "inspect");
  assert.equal(planMap(w3).B.window, "W3");
  assert.equal(planMap(w3).C.action, "inspect");
  assert.equal(planMap(w3).C.window, "W3");

  const noTech = (await fetch(`${baseUrl}/plan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(WHATIF_SCENARIOS.no_technicians),
  }).then((r) => r.json())) as PlanResponse;
  for (const id of ["A", "B", "C"]) {
    assert.equal(planMap(noTech)[id].action, "escalate");
    assert.equal(planMap(noTech)[id].technician, null);
  }

  const noMotor = (await fetch(`${baseUrl}/plan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(WHATIF_SCENARIOS.no_motor_stock),
  }).then((r) => r.json())) as PlanResponse;
  assert.equal(planMap(noMotor).A.action, "escalate");
  assert.equal(planMap(noMotor).C.action, "inspect");
  assert.equal(infeasibleMap(noMotor).A.reason, "no spare motor in stock");
  assert.equal(infeasibleMap(noMotor).C.reason, "no spare motor in stock");

  const lowConf = (await fetch(`${baseUrl}/plan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(LOW_CONFIDENCE),
  }).then((r) => r.json())) as PlanResponse;
  const pLow = planMap(lowConf);
  assert.notEqual(pLow.B.action, "defer");
  assert.equal(pLow.B.needs_manual_inspection, true);
  assert.ok(pLow.B.reason.toLowerCase().includes("low"));
  assert.ok(pLow.B.reason.toLowerCase().includes("confidence"));
});

test("POST /plan missing machine returns 422 and fallback triggers on solver throw", async () => {
  const badPayload = JSON.parse(JSON.stringify(BASE_SCENARIO));
  badPayload.ml_output.push({
    machine_id: "M99",
    risk_score: 0.65,
    rul_hours: 30,
    confidence: 0.85,
  });
  const badRes = await fetch(`${baseUrl}/plan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(badPayload),
  });
  assert.equal(badRes.status, 422);
  const errText = await badRes.text();
  assert.ok(errText.includes("M99"));

  const fb = runOptimizer(BASE_SCENARIO, () => {
    throw new Error("forced solver crash");
  });
  assert.equal(fb.status, "FALLBACK");
  assert.equal(fb.plan.length, 3);
});

test("POST /parse and /pipeline offline fallback", async () => {
  const parsed = await fetch(`${baseUrl}/parse`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "2 spare bearings, Ramesh free Sunday" }),
  }).then((r) => r.json());
  assert.deepEqual(parsed.parsed.parts, { bearing: 2 });
  assert.deepEqual(parsed.parsed.technicians, [{ name: "Ramesh", free_windows: ["W3"] }]);

  const pipeline = await fetch(`${baseUrl}/pipeline`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "1 motor, 2 bearings, Ramesh free Sunday" }),
  }).then((r) => r.json());
  assert.equal(pipeline.plan_result.status, "OPTIMAL");
  assert.equal(planMap(pipeline.plan_result).A.action, "escalate");
  assert.ok(pipeline.work_order.toUpperCase().includes("ESCALATE"));
  assert.ok(pipeline.evidence[0].citations.length > 0);
});

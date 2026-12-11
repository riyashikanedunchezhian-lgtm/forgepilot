# ForgePilot AI

**ForgePilot AI** is a predictive-maintenance decision optimizer and work-order planning system for factory machinery. Rather than ranking alerts by failure risk alone, it combines machine health telemetry, spare-part inventory, technician schedules, and repair window capacities to produce an executable maintenance plan and a cited shift work order.

---

## High-Level Architecture

```text
+-----------------------------------------------------------------------+
|                     React Dashboard (Vite + Tailwind)                 |
|     Maintenance Planner   |   Scenario Editor   |   API & Health      |
+-----------------------------------+-----------------------------------+
                                    | HTTP / JSON (Port 3000)
                                    v
+-----------------------------------------------------------------------+
|                   Express Server & Schema Validation                  |
|         /demo  /scenarios  /plan  /parse  /pipeline  /health          |
+-----------------+---------------------------------+-------------------+
                  |                                 |
                  v                                 v
+---------------------------------+   +---------------------------------+
|         Agent Layer             |   |         Decision Layer          |
|  - Note Parser (Gemini / Rules) |   |  - Exact Branch-and-Bound       |
|  - RAG-lite Manual Retriever    |   |    Optimizer (OPTIMAL)          |
|  - Work-Order Reporter          |   |  - Greedy Fallback (FALLBACK)   |
|    (Gemini / Template)          |   |  - Plan vs. Baseline Metrics    |
+-----------------+---------------+   +---------------------------------+
                  |
                  v
+---------------------------------+
|   Manuals & Logs Knowledge Base |
|       data/manuals.json         |
+---------------------------------+
```

### Core Layers

1. **Web Interface (`src/client/`)**
   - **Maintenance Planner**: Select scenarios, apply supervisor shift notes, compare optimized vs. risk-only baseline KPIs, inspect per-machine actions and blocked repair constraints, and review the generated work order with citations.
   - **Scenario Editor**: Adjust machine telemetry (`risk_score`, `rul_hours`, `confidence`), repair specs, spare-part stock, technician availability, and window capacities.
   - **API & Health**: Monitor server and Gemini availability and test endpoints directly.

2. **API & Validation (`src/server.ts`, `src/schemas.ts`)**
   - Unified Express server serving both the React client and REST endpoints on port `3000`.
   - Validates all incoming payloads with Zod and returns structured `422` errors for invalid inputs or missing machine definitions.

3. **Decision Layer (`src/optimizer.ts`, `src/fallback.ts`)**
   - **Exact Optimizer**: Branch-and-bound solver minimizing total operational and delay-weighted risk cost subject to Remaining Useful Life (RUL) deadlines, maintenance window capacities, technician availability, and spare-part stock.
   - **Greedy Fallback**: Deterministic heuristic planner prioritized by `risk_score × criticality` if optimization is interrupted or fails.
   - **Diagnostics & Metrics**: Explains why unscheduled repairs were blocked and compares planned downtime, unplanned high-risk count, infeasible recommendations, and residual risk against a naive risk-only baseline.

4. **Agent Layer (`src/agentLayer/`)**
   - **Supervisor Note Parser (`parser.ts`)**: Extracts spare-part stock and technician schedule overrides from natural-language notes. Uses **Google Gemini** (`gemini-4-hydrogen` via `@google/genai`) when `GEMINI_API_KEY` is configured, with automatic fallback to a deterministic regex parser.
   - **RAG-lite Retriever (`rag.ts`)**: Matches machine IDs, actions, and parts against `data/manuals.json` to retrieve relevant service manual excerpts and maintenance logs.
   - **Work-Order Reporter (`reporter.ts`)**: Synthesizes a concise, floor-ready work order citing manual/log IDs inline via Gemini, falling back to a deterministic template offline.

---

## High-Level Workflow

1. **Select or Customize Scenario**
   Load baseline or what-if telemetry (`Machines A, B, C`) along with shop-floor resources (spare parts, technician windows, slot capacities).

2. **Parse Shift Supervisor Note** *(Optional)*
   Submit free text (e.g., *"No spare motor. Ramesh free Sunday"*) to extract structured overrides and merge them into the active resource constraints.

3. **Optimize Maintenance Schedule**
   The decision engine assigns each machine one of four actions—**Repair**, **Inspect**, **Defer**, or **Escalate**—ensuring no recommended action violates RUL, window capacity, technician, or inventory limits.

4. **Retrieve Evidence & Generate Work Order**
   Each machine's recommendation is paired with manual/log citations from `data/manuals.json` and formatted into an actionable supervisor work order alongside Plan vs. Baseline impact metrics.

---

## Built-In Scenarios

- **`base`**: Standard profile where Machine A requires immediate motor repair, Machine C inspects while waiting on motor stock, and Machine B inspects in a later window.
- **`low_confidence`**: Drops Machine B's confidence (`0.40`) to trigger `needs_manual_inspection`.
- **`tight_rul`**: Reduces Machine C's RUL to `10h`, making later maintenance windows infeasible.
- **`toy_model`**: Derives risk, RUL, and confidence from synthetic vibration, temperature, and operating-hour inputs.
- **What-If Variants**: `tech_only_w3`, `no_technicians`, and `no_motor_stock`.

---

## API Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/health` | Core decision layer health check |
| `GET` | `/p3/health` | Agent layer and Gemini availability status |
| `GET` | `/demo` | Base predictive-maintenance scenario |
| `GET` | `/demo/whatif` | What-if resource constraint variants |
| `GET` | `/scenarios` | ML scenario payloads (`base`, `low_confidence`, `tight_rul`, `toy_model`) |
| `POST` | `/parse` | Parse a supervisor note into structured part/technician overrides |
| `POST` | `/plan` | Compute an optimized maintenance schedule from `ml_output` and `resources` |
| `POST` | `/pipeline` | End-to-end note parsing, optimization, manual citation retrieval, and work-order generation |

---

## Running & Configuration

```bash
# Install dependencies
npm install

# Start development server (Express + Vite on port 3000)
npm run dev

# Type-check and build production bundles
npm run lint
npm run build
npm start
```

### Environment Variables (`.env.example`)

- `PORT` — Server port (defaults to `3000`).
- `GEMINI_API_KEY` — Optional server-side Google Gemini API key; when unset (or when `FORGEPILOT_OFFLINE=1`), the agent layer runs cleanly on its deterministic rule parser and template reporter.
- `FORGEPILOT_MODEL` — Gemini model identifier (defaults to `gemini-4-hydrogen`).
- `FORGEPILOT_OFFLINE` — Set to `1` to force offline rule/template fallback mode.

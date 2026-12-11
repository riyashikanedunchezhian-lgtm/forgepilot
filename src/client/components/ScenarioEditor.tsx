import { Plus, RotateCcw, Trash2 } from "lucide-react";
import type { Scenario } from "../types";

interface ScenarioEditorProps {
  scenario: Scenario;
  onChange: (next: Scenario) => void;
  onSolvePlan: () => void;
  onRunPipeline: () => void;
  onReset: () => void;
  busy: boolean;
}

export function ScenarioEditor({
  scenario,
  onChange,
  onSolvePlan,
  onRunPipeline,
  onReset,
  busy,
}: ScenarioEditorProps) {
  const updateMl = (
    index: number,
    field: "risk_score" | "rul_hours" | "confidence",
    raw: string,
  ) => {
    const val = Number.parseFloat(raw);
    if (Number.isNaN(val)) return;
    const next = structuredClone(scenario);
    if (field === "risk_score" || field === "confidence") {
      next.ml_output[index][field] = Math.min(1, Math.max(0, val));
    } else {
      next.ml_output[index][field] = Math.max(0, val);
    }
    onChange(next);
  };

  const updateMachineRes = (
    machineId: string,
    field: "criticality" | "repair_min" | "inspect_min" | "part",
    raw: string,
  ) => {
    const next = structuredClone(scenario);
    const target = next.resources.machines[machineId];
    if (!target) return;
    if (field === "part") {
      target.part = raw;
    } else {
      const val = Number.parseInt(raw, 10);
      if (Number.isNaN(val)) return;
      if (field === "criticality") {
        target.criticality = Math.min(10, Math.max(1, val));
      } else {
        target[field] = Math.max(0, val);
      }
    }
    onChange(next);
  };

  const updatePartStock = (partName: string, raw: string) => {
    const val = Number.parseInt(raw, 10);
    if (Number.isNaN(val)) return;
    const next = structuredClone(scenario);
    next.resources.parts[partName] = Math.max(0, val);
    onChange(next);
  };

  const toggleTechWindow = (techIdx: number, winId: string) => {
    const next = structuredClone(scenario);
    const tech = next.resources.technicians[techIdx];
    if (!tech) return;
    if (tech.free_windows.includes(winId)) {
      tech.free_windows = tech.free_windows.filter((id) => id !== winId);
    } else {
      tech.free_windows = [...tech.free_windows, winId];
    }
    onChange(next);
  };

  const addTechnician = () => {
    const next = structuredClone(scenario);
    const idx = next.resources.technicians.length + 1;
    next.resources.technicians.push({
      name: `Tech ${idx}`,
      free_windows: next.resources.windows.map((w) => w.id),
    });
    onChange(next);
  };

  const removeTechnician = (techIdx: number) => {
    const next = structuredClone(scenario);
    next.resources.technicians.splice(techIdx, 1);
    onChange(next);
  };

  const updateTechName = (techIdx: number, name: string) => {
    const next = structuredClone(scenario);
    if (next.resources.technicians[techIdx]) {
      next.resources.technicians[techIdx].name = name;
      onChange(next);
    }
  };

  const updateWindowField = (
    winIdx: number,
    field: "capacity_min" | "delay_h" | "downtime_rate",
    raw: string,
  ) => {
    const val = field === "delay_h" ? Number.parseFloat(raw) : Number.parseInt(raw, 10);
    if (Number.isNaN(val)) return;
    const next = structuredClone(scenario);
    next.resources.windows[winIdx][field] = Math.max(0, val);
    onChange(next);
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-lg px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Interactive Scenario & Resource Parameters
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Adjust ML telemetry, spare parts, technician windows, or slot capacity and solve directly against POST /plan.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onReset}
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Preset
          </button>
          <button
            type="button"
            onClick={onSolvePlan}
            disabled={busy}
            className="px-4 py-2 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            Solve Plan Only
          </button>
          <button
            type="button"
            onClick={onRunPipeline}
            disabled={busy}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            Run Full Pipeline
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">
            Machine Telemetry & Repair Specifications
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="py-2.5 px-4 whitespace-nowrap">Machine</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Risk Score (0–1)</th>
                <th className="py-2.5 px-4 whitespace-nowrap">RUL (Hours)</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Confidence (0–1)</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Criticality (1–10)</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Repair (min)</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Inspect (min)</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Required Part</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {scenario.ml_output.map((item, idx) => {
                const mRes = scenario.resources.machines[item.machine_id];
                return (
                  <tr key={item.machine_id}>
                    <td className="py-2.5 px-4 font-mono font-medium text-slate-900">
                      {item.machine_id}
                    </td>
                    <td className="py-2 px-4">
                      <input
                        type="number"
                        step="0.05"
                        min="0"
                        max="1"
                        value={item.risk_score}
                        onChange={(e) => updateMl(idx, "risk_score", e.target.value)}
                        className="w-24 px-2.5 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </td>
                    <td className="py-2 px-4">
                      <input
                        type="number"
                        step="1"
                        min="0"
                        value={item.rul_hours}
                        onChange={(e) => updateMl(idx, "rul_hours", e.target.value)}
                        className="w-24 px-2.5 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </td>
                    <td className="py-2 px-4">
                      <input
                        type="number"
                        step="0.05"
                        min="0"
                        max="1"
                        value={item.confidence}
                        onChange={(e) => updateMl(idx, "confidence", e.target.value)}
                        className="w-24 px-2.5 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </td>
                    <td className="py-2 px-4">
                      <input
                        type="number"
                        step="1"
                        min="1"
                        max="10"
                        value={mRes?.criticality ?? 5}
                        onChange={(e) =>
                          updateMachineRes(item.machine_id, "criticality", e.target.value)
                        }
                        className="w-20 px-2.5 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </td>
                    <td className="py-2 px-4">
                      <input
                        type="number"
                        step="10"
                        min="0"
                        value={mRes?.repair_min ?? 60}
                        onChange={(e) =>
                          updateMachineRes(item.machine_id, "repair_min", e.target.value)
                        }
                        className="w-24 px-2.5 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </td>
                    <td className="py-2 px-4">
                      <input
                        type="number"
                        step="5"
                        min="0"
                        value={mRes?.inspect_min ?? 30}
                        onChange={(e) =>
                          updateMachineRes(item.machine_id, "inspect_min", e.target.value)
                        }
                        className="w-24 px-2.5 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </td>
                    <td className="py-2 px-4">
                      <input
                        type="text"
                        value={mRes?.part ?? ""}
                        onChange={(e) =>
                          updateMachineRes(item.machine_id, "part", e.target.value)
                        }
                        className="w-28 px-2.5 py-1.5 text-sm border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">Spare Parts Stock</h3>
          </div>
          <div className="divide-y divide-slate-200">
            {Object.entries(scenario.resources.parts).map(([partName, count]) => (
              <div
                key={partName}
                className="px-5 py-3 flex items-center justify-between gap-4"
              >
                <span className="text-sm font-medium text-slate-800 capitalize">{partName}</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={count}
                  onChange={(e) => updatePartStock(partName, e.target.value)}
                  className="w-24 px-2.5 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
            <h3 className="text-sm font-semibold text-slate-900">Technician Availability</h3>
            <button
              type="button"
              onClick={addTechnician}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Technician
            </button>
          </div>
          {scenario.resources.technicians.length === 0 ? (
            <div className="p-5 text-sm text-slate-500">
              No technicians scheduled. Solving will escalate high-risk machines.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {scenario.resources.technicians.map((tech, tIdx) => (
                <div key={`${tech.name}-${tIdx}`} className="px-5 py-3 space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <input
                      type="text"
                      value={tech.name}
                      onChange={(e) => updateTechName(tIdx, e.target.value)}
                      className="px-2.5 py-1 text-sm font-medium text-slate-900 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                    <button
                      type="button"
                      onClick={() => removeTechnician(tIdx)}
                      aria-label={`Remove ${tech.name}`}
                      className="p-1.5 text-slate-400 hover:text-red-700 rounded transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {scenario.resources.windows.map((w) => {
                      const active = tech.free_windows.includes(w.id);
                      return (
                        <button
                          key={w.id}
                          type="button"
                          onClick={() => toggleTechWindow(tIdx, w.id)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            active
                              ? "bg-blue-50 border-blue-200 text-blue-800"
                              : "bg-white border-slate-200 text-slate-500 hover:text-slate-800"
                          }`}
                        >
                          {w.id} · {w.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">Maintenance Windows</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="py-2.5 px-4 whitespace-nowrap">Window ID</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Label</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Capacity (min)</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Delay (h)</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Downtime Rate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {scenario.resources.windows.map((w, wIdx) => (
                <tr key={w.id}>
                  <td className="py-2.5 px-4 font-mono font-medium text-slate-900">{w.id}</td>
                  <td className="py-2.5 px-4 text-slate-700">{w.label}</td>
                  <td className="py-2 px-4">
                    <input
                      type="number"
                      min="0"
                      step="15"
                      value={w.capacity_min}
                      onChange={(e) =>
                        updateWindowField(wIdx, "capacity_min", e.target.value)
                      }
                      className="w-24 px-2.5 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </td>
                  <td className="py-2 px-4">
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={w.delay_h}
                      onChange={(e) => updateWindowField(wIdx, "delay_h", e.target.value)}
                      className="w-24 px-2.5 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </td>
                  <td className="py-2 px-4">
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={w.downtime_rate}
                      onChange={(e) =>
                        updateWindowField(wIdx, "downtime_rate", e.target.value)
                      }
                      className="w-24 px-2.5 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  CalendarClock,
  Menu,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  fetchAgentHealth,
  fetchApiInfo,
  fetchDemo,
  fetchHealth,
  fetchScenarios,
  fetchWhatIf,
  postParse,
  postPipeline,
  postPlan,
} from "./api";
import { ApiInspector } from "./components/ApiInspector";
import { ScenarioEditor } from "./components/ScenarioEditor";
import { ScheduleTable } from "./components/ScheduleTable";
import { WorkOrderPanel } from "./components/WorkOrderPanel";
import type {
  AgentHealth,
  EndpointMeta,
  ParseResult,
  PipelineResponse,
  PlanResponse,
  Scenario,
} from "./types";

type ActiveTab = "planner" | "editor" | "api";

interface PresetEntry {
  key: string;
  label: string;
  group: "ml" | "whatif";
  scenario: Scenario;
}

const SAMPLE_NOTES = [
  "No spare motor. Ramesh free Sunday",
  "2 spare bearings, Ramesh free Sunday",
  "No spare motor. Ramesh is on leave",
  "1 motor and 2 bearings in stock, Ramesh available all week",
];

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("planner");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [presets, setPresets] = useState<PresetEntry[]>([]);
  const [selectedPresetKey, setSelectedPresetKey] = useState<string>("base");
  const [scenario, setScenario] = useState<Scenario | null>(null);

  const [noteText, setNoteText] = useState<string>("");
  const [parsePreview, setParsePreview] = useState<ParseResult | null>(null);
  const [planResult, setPlanResult] = useState<PlanResponse | null>(null);
  const [pipelineResult, setPipelineResult] = useState<PipelineResponse | null>(null);

  const [coreHealthy, setCoreHealthy] = useState<boolean | null>(null);
  const [agentHealth, setAgentHealth] = useState<AgentHealth | null>(null);
  const [endpoints, setEndpoints] = useState<EndpointMeta[]>([]);

  const [loadingInit, setLoadingInit] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [llmNotice, setLlmNotice] = useState<string | null>(null);

  const loadHealth = useCallback(async () => {
    try {
      const [h, p3, info] = await Promise.all([
        fetchHealth(),
        fetchAgentHealth(),
        fetchApiInfo(),
      ]);
      setCoreHealthy(h.ok);
      setAgentHealth(p3);
      if (p3.notice) {
        setLlmNotice(p3.notice);
      }
      setEndpoints(info.endpoints);
    } catch {
      setCoreHealthy(false);
    }
  }, []);

  const executePipeline = useCallback(async (text: string, sc: Scenario) => {
    setBusy(true);
    setError(null);
    try {
      const res = await postPipeline(text, sc);
      setPipelineResult(res);
      setPlanResult(res.plan_result);
      setLlmNotice(res.llm_notice ?? null);
      if (res.parsed) {
        setParsePreview(res.parsed);
      } else {
        setParsePreview(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Pipeline request failed");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoadingInit(true);
      try {
        const [demoData, mlScenarios, whatifScenarios] = await Promise.all([
          fetchDemo(),
          fetchScenarios(),
          fetchWhatIf(),
        ]);
        if (!active) return;

        const rawList: PresetEntry[] = [
          { key: "base", label: "Base Scenario", group: "ml", scenario: mlScenarios.base ?? demoData },
          {
            key: "low_confidence",
            label: "Low Confidence",
            group: "ml",
            scenario: mlScenarios.low_confidence,
          },
          { key: "tight_rul", label: "Tight RUL", group: "ml", scenario: mlScenarios.tight_rul },
          { key: "toy_model", label: "Toy Model", group: "ml", scenario: mlScenarios.toy_model },
          {
            key: "tech_only_w3",
            label: "Tech Only W3",
            group: "whatif",
            scenario: whatifScenarios.tech_only_w3,
          },
          {
            key: "no_technicians",
            label: "No Technicians",
            group: "whatif",
            scenario: whatifScenarios.no_technicians,
          },
          {
            key: "no_motor_stock",
            label: "No Motor Stock",
            group: "whatif",
            scenario: whatifScenarios.no_motor_stock,
          },
        ];
        const list = rawList.filter((entry) => Boolean(entry.scenario));

        setPresets(list);
        const initial = structuredClone(list[0].scenario);
        setScenario(initial);
        await Promise.all([loadHealth(), executePipeline("", initial)]);
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load scenarios from backend");
        }
      } finally {
        if (active) {
          setLoadingInit(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [executePipeline, loadHealth]);

  const handleSelectPreset = async (preset: PresetEntry) => {
    const cloned = structuredClone(preset.scenario);
    setSelectedPresetKey(preset.key);
    setScenario(cloned);
    setNoteText("");
    setParsePreview(null);
    await executePipeline("", cloned);
  };

  const handleParseOnly = async () => {
    if (!noteText.trim()) {
      setParsePreview(null);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await postParse(noteText);
      setParsePreview(res);
      if (res.llm_notice) {
        setLlmNotice(res.llm_notice);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to parse supervisor note");
    } finally {
      setBusy(false);
    }
  };

  const handleSolvePlanOnly = async () => {
    if (!scenario) return;
    setBusy(true);
    setError(null);
    try {
      const res = await postPlan(scenario);
      setPlanResult(res);
      setPipelineResult(null);
      setActiveTab("planner");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to optimize plan");
    } finally {
      setBusy(false);
    }
  };

  const handleRunPipeline = async () => {
    if (!scenario) return;
    await executePipeline(noteText, scenario);
  };

  const handleResetPreset = () => {
    const match = presets.find((p) => p.key === selectedPresetKey);
    if (match) {
      const cloned = structuredClone(match.scenario);
      setScenario(cloned);
    }
  };

  const activePresetLabel =
    presets.find((p) => p.key === selectedPresetKey)?.label ?? "Custom Scenario";
  const effectiveResources = pipelineResult?.resources_used ?? scenario?.resources;

  const navItems: Array<{ id: ActiveTab; label: string; icon: typeof CalendarClock }> = [
    { id: "planner", label: "Maintenance Planner", icon: CalendarClock },
    { id: "editor", label: "Scenario Editor", icon: SlidersHorizontal },
    { id: "api", label: "API & Health", icon: Activity },
  ];

  const pageTitle =
    activeTab === "planner"
      ? "Maintenance Planner"
      : activeTab === "editor"
        ? "Scenario Editor"
        : "API & Health";

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-60 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-slate-200">
        <div className="h-14 px-5 flex items-center border-b border-slate-200">
          <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            ForgePilot AI
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? "bg-blue-50 text-blue-800"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 text-xs text-slate-500 space-y-1">
          <div className="font-medium text-slate-700">Runtime Mode</div>
          <div>
            {agentHealth?.llm
              ? `LLM Active · ${agentHealth.model}`
              : "Deterministic · Offline Rules"}
          </div>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-50 w-64 bg-white h-full border-r border-slate-200 flex flex-col">
            <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200">
              <span className="font-display text-base font-bold text-slate-900">
                ForgePilot AI
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                aria-label="Close navigation"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="p-3 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? "bg-blue-50 text-blue-800"
                        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 lg:pl-60 flex flex-col min-w-0">
        {/* Top Bar Contract: Breadcrumb on left, 1 primary action on right */}
        <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-8 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm text-slate-500 truncate">
              <span className="font-medium text-slate-900 whitespace-nowrap">Operations</span>
              <span aria-hidden="true">/</span>
              <span className="whitespace-nowrap">{pageTitle}</span>
              <span aria-hidden="true">/</span>
              <span className="text-slate-700 truncate">{activePresetLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleRunPipeline}
              disabled={busy || !scenario}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              {busy ? "Running..." : "Run Pipeline"}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto space-y-6">
          {error && (
            <div className="px-4 py-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800 flex items-center justify-between gap-4">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                className="text-xs font-medium text-red-700 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {llmNotice && (
            <div className="px-4 py-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-900 flex items-center justify-between gap-4">
              <span>{llmNotice}</span>
              <button
                type="button"
                onClick={() => setLlmNotice(null)}
                className="text-xs font-medium text-amber-800 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {activeTab === "planner" && (
            <>
              {/* Scenario Presets Toolbar */}
              <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h1 className="text-lg font-display font-semibold text-slate-900">
                      Predictive Maintenance Decision Layer
                    </h1>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Select an operational scenario and apply supervisor shift notes before generating work orders.
                    </p>
                  </div>
                  {planResult && (
                    <div className="text-xs text-slate-600 whitespace-nowrap">
                      Solver: <span className="font-mono font-semibold text-slate-900">{planResult.status}</span>
                      {" · "}
                      Baseline Order: <span className="font-mono text-slate-900">{planResult.baseline.join(" → ")}</span>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg">
                  {presets.map((preset) => {
                    const active = selectedPresetKey === preset.key;
                    return (
                      <button
                        key={preset.key}
                        type="button"
                        onClick={() => handleSelectPreset(preset)}
                        disabled={busy}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? "bg-white text-slate-900 shadow-xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                {/* Supervisor Note Input + /parse + /pipeline */}
                <div className="pt-2 border-t border-slate-200 space-y-3">
                  <div className="flex flex-col sm:flex-row gap-3">
                    <input
                      type="text"
                      value={noteText}
                      onChange={(e) => setNoteText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          handleRunPipeline();
                        }
                      }}
                      placeholder="Enter shift supervisor note (e.g. No spare motor. Ramesh free Sunday)"
                      className="flex-1 px-3.5 py-2 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={handleParseOnly}
                        disabled={busy || !noteText.trim()}
                        className="px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        Parse Note
                      </button>
                      <button
                        type="button"
                        onClick={handleRunPipeline}
                        disabled={busy || !scenario}
                        className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        Apply & Run
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-slate-500">Quick notes:</span>
                    {SAMPLE_NOTES.map((sample) => (
                      <button
                        key={sample}
                        type="button"
                        onClick={() => setNoteText(sample)}
                        className="px-2.5 py-1 text-xs text-slate-700 bg-slate-50 border border-slate-200 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                      >
                        {sample}
                      </button>
                    ))}
                  </div>

                  {parsePreview && (
                    <div className="px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700 flex flex-wrap items-center gap-x-4 gap-y-1">
                      <span className="font-semibold text-slate-900">
                        Parsed overrides ({parsePreview.source})
                      </span>
                      <span>
                        Parts:{" "}
                        <span className="font-mono text-slate-900">
                          {Object.keys(parsePreview.parsed.parts).length > 0
                            ? JSON.stringify(parsePreview.parsed.parts)
                            : "none"}
                        </span>
                      </span>
                      <span>
                        Technicians:{" "}
                        <span className="font-mono text-slate-900">
                          {parsePreview.parsed.technicians.length > 0
                            ? parsePreview.parsed.technicians
                                .map((t) => `${t.name} [${t.free_windows.join(", ") || "off"}]`)
                                .join("; ")
                            : "unchanged"}
                        </span>
                      </span>
                    </div>
                  )}
                </div>
              </section>

              {/* 4-Column Plan vs Baseline Metrics Strip */}
              {planResult && (
                <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="bg-white border border-slate-200 rounded-lg p-4">
                    <div className="text-xs font-medium text-slate-500">Planned Downtime</div>
                    <div className="mt-1.5 text-2xl font-display font-semibold text-slate-900 tabular-nums">
                      {planResult.metrics.plan.downtime_min} min
                    </div>
                    <div className="mt-1 text-xs text-slate-500 tabular-nums">
                      Risk-only baseline: {planResult.metrics.baseline.downtime_min} min
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-lg p-4">
                    <div className="text-xs font-medium text-slate-500">Unplanned High Risk</div>
                    <div className="mt-1.5 text-2xl font-display font-semibold text-slate-900 tabular-nums">
                      {planResult.metrics.plan.unplanned_high_risk}
                    </div>
                    <div className="mt-1 text-xs text-slate-500 tabular-nums">
                      Risk-only baseline: {planResult.metrics.baseline.unplanned_high_risk}
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-lg p-4">
                    <div className="text-xs font-medium text-slate-500">
                      Infeasible Recommendations
                    </div>
                    <div className="mt-1.5 text-2xl font-display font-semibold text-slate-900 tabular-nums">
                      {planResult.metrics.plan.infeasible_recommendations}
                    </div>
                    <div className="mt-1 text-xs text-slate-500 tabular-nums">
                      Risk-only baseline: {planResult.metrics.baseline.infeasible_recommendations} failed
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-lg p-4">
                    <div className="text-xs font-medium text-slate-500">Residual Risk Score</div>
                    <div className="mt-1.5 text-2xl font-display font-semibold text-slate-900 tabular-nums">
                      {planResult.metrics.plan.residual_risk.toFixed(3)}
                    </div>
                    <div className="mt-1 text-xs text-slate-500 tabular-nums">
                      Risk-only baseline: {planResult.metrics.baseline.residual_risk.toFixed(3)}
                    </div>
                  </div>
                </section>
              )}

              {/* Optimized Schedule + Blocked Constraints */}
              <ScheduleTable
                plan={planResult?.plan ?? []}
                infeasible={planResult?.infeasible ?? []}
                mlOutput={scenario?.ml_output ?? []}
                windows={effectiveResources?.windows ?? []}
                loading={loadingInit || busy}
              />

              {/* Active Resources Summary Strip */}
              {effectiveResources && (
                <section className="bg-white border border-slate-200 rounded-lg px-5 py-3.5 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-600">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="font-semibold text-slate-900">Active Resources</span>
                    <span>
                      Parts:{" "}
                      <span className="font-mono text-slate-900">
                        {Object.entries(effectiveResources.parts)
                          .map(([k, v]) => `${k}=${v}`)
                          .join(" · ")}
                      </span>
                    </span>
                    <span>
                      Technicians:{" "}
                      <span className="font-mono text-slate-900">
                        {effectiveResources.technicians.length > 0
                          ? effectiveResources.technicians
                              .map((t) => `${t.name} (${t.free_windows.join(",") || "none"})`)
                              .join(" · ")
                          : "none"}
                      </span>
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab("editor")}
                    className="text-blue-700 font-medium hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Edit Parameters
                  </button>
                </section>
              )}

              {/* Shift Work Order + Manual Citations */}
              <WorkOrderPanel
                workOrder={pipelineResult?.work_order ?? null}
                source={pipelineResult?.source ?? null}
                evidence={pipelineResult?.evidence ?? []}
                loading={loadingInit || busy}
              />
            </>
          )}

          {activeTab === "editor" && scenario && (
            <ScenarioEditor
              scenario={scenario}
              onChange={setScenario}
              onSolvePlan={handleSolvePlanOnly}
              onRunPipeline={async () => {
                await handleRunPipeline();
                setActiveTab("planner");
              }}
              onReset={handleResetPreset}
              busy={busy}
            />
          )}

          {activeTab === "api" && scenario && (
            <ApiInspector
              coreHealthy={coreHealthy}
              agentHealth={agentHealth}
              endpoints={endpoints}
              activeScenario={scenario}
              noteText={noteText}
              onRefreshHealth={loadHealth}
            />
          )}
        </main>
      </div>
    </div>
  );
}

export default App;

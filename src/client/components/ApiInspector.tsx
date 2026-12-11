import { useState } from "react";
import { RefreshCw, Play } from "lucide-react";
import { postParse, postPipeline, postPlan } from "../api";
import type { AgentHealth, EndpointMeta, Scenario } from "../types";

interface ApiInspectorProps {
  coreHealthy: boolean | null;
  agentHealth: AgentHealth | null;
  endpoints: EndpointMeta[];
  activeScenario: Scenario;
  noteText: string;
  onRefreshHealth: () => void;
}

export function ApiInspector({
  coreHealthy,
  agentHealth,
  endpoints,
  activeScenario,
  noteText,
  onRefreshHealth,
}: ApiInspectorProps) {
  const [selectedEndpoint, setSelectedEndpoint] = useState<string>("/pipeline");
  const [responseJson, setResponseJson] = useState<string>("");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runLiveTest = async (path: string) => {
    setSelectedEndpoint(path);
    setRunning(true);
    setError(null);
    try {
      let data: unknown;
      if (path === "/health") {
        const res = await fetch("/health");
        data = await res.json();
      } else if (path === "/p3/health") {
        const res = await fetch("/p3/health");
        data = await res.json();
      } else if (path === "/demo") {
        const res = await fetch("/demo");
        data = await res.json();
      } else if (path === "/demo/whatif") {
        const res = await fetch("/demo/whatif");
        data = await res.json();
      } else if (path === "/scenarios") {
        const res = await fetch("/scenarios");
        data = await res.json();
      } else if (path === "/parse") {
        data = await postParse(noteText || "2 spare bearings, Ramesh free Sunday");
      } else if (path === "/plan") {
        data = await postPlan(activeScenario);
      } else {
        data = await postPipeline(noteText, activeScenario);
      }
      setResponseJson(JSON.stringify(data, null, 2));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed");
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-lg p-5 flex items-start justify-between gap-4">
          <div>
            <div className="text-xs font-medium text-slate-500">Decision Optimizer · GET /health</div>
            <div className="mt-1.5 text-lg font-display font-semibold text-slate-900">
              {coreHealthy === null
                ? "Checking..."
                : coreHealthy
                  ? "Healthy · Ready"
                  : "Unavailable"}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Exact branch-and-bound maintenance scheduler with greedy fallback.
            </p>
          </div>
          <button
            type="button"
            onClick={onRefreshHealth}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500">Agent Layer · GET /p3/health</div>
          <div className="mt-1.5 text-lg font-display font-semibold text-slate-900">
            {agentHealth === null
              ? "Checking..."
              : agentHealth.llm
                ? `Online · ${agentHealth.model}`
                : agentHealth.quota_exhausted
                  ? "Quota Reached · Offline Fallback"
                  : "Offline Rule & Template Mode"}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {agentHealth?.notice
              ? agentHealth.notice
              : agentHealth?.llm
                ? `Server-side ${agentHealth.provider === "groq" ? "Groq" : "Gemini"} API active; parser and reporter use live LLM calls.`
                : "Offline fallback active; using regex parser and deterministic template reporter."}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">Registered Endpoints</h3>
          </div>
          <div className="divide-y divide-slate-200">
            {endpoints.map((ep) => (
              <div
                key={ep.path}
                className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 transition-colors"
              >
                <div className="min-w-0">
                  <div className="flex items-baseline gap-2">
                    <span className="font-mono text-xs font-semibold text-blue-700">
                      {ep.method}
                    </span>
                    <span className="font-mono text-sm text-slate-900">{ep.path}</span>
                  </div>
                  <p className="text-xs text-slate-500 truncate mt-0.5">{ep.description}</p>
                </div>
                <button
                  type="button"
                  onClick={() => runLiveTest(ep.path)}
                  disabled={running}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  <Play className="w-3 h-3" />
                  Test
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
            <h3 className="text-sm font-semibold text-slate-900">
              Live Response · <span className="font-mono">{selectedEndpoint}</span>
            </h3>
            <button
              type="button"
              onClick={() => runLiveTest(selectedEndpoint)}
              disabled={running}
              className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              {running ? "Running..." : "Send Request"}
            </button>
          </div>
          <div className="p-5">
            {error && (
              <div className="mb-3 p-3 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md">
                {error}
              </div>
            )}
            {responseJson ? (
              <pre className="p-4 bg-slate-950 text-slate-100 text-xs font-mono rounded-md overflow-x-auto max-h-[460px] overflow-y-auto">
                {responseJson}
              </pre>
            ) : (
              <p className="text-sm text-slate-500">
                Select any endpoint on the left and click Test to inspect the live JSON response.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

import { useState } from "react";
import { ChevronDown, ChevronRight, Copy, Check } from "lucide-react";
import type { PlanItemWithCitations } from "../types";

interface WorkOrderPanelProps {
  workOrder: string | null;
  source: "llm" | "template" | null;
  evidence: PlanItemWithCitations[];
  loading: boolean;
}

export function WorkOrderPanel({
  workOrder,
  source,
  evidence,
  loading,
}: WorkOrderPanelProps) {
  const [expandedMachine, setExpandedMachine] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!workOrder) return;
    try {
      await navigator.clipboard.writeText(workOrder);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <section className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-baseline gap-2 min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 whitespace-nowrap">
              Shift Work Order
            </h2>
            {source && (
              <span className="text-xs text-slate-500 whitespace-nowrap">
                · {source === "llm" ? "Generated via LLM" : "Deterministic template"}
              </span>
            )}
          </div>
          {workOrder && (
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? "Copied" : "Copy Text"}
            </button>
          )}
        </div>

        <div className="p-5">
          {loading && !workOrder ? (
            <div className="space-y-3">
              <div className="h-4 bg-slate-100 rounded w-5/6 animate-pulse" />
              <div className="h-4 bg-slate-100 rounded w-full animate-pulse" />
              <div className="h-4 bg-slate-100 rounded w-4/5 animate-pulse" />
            </div>
          ) : workOrder ? (
            <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-slate-800">
              {workOrder}
            </pre>
          ) : (
            <p className="text-sm text-slate-500">
              Click Run Pipeline to generate a plain-language work order with manual citations.
            </p>
          )}
        </div>
      </section>

      <section className="lg:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 className="text-sm font-semibold text-slate-900">Manual & Log Citations</h2>
          <span className="text-xs text-slate-500 tabular-nums">
            {evidence.reduce((acc, item) => acc + item.citations.length, 0)} references
          </span>
        </div>

        {evidence.length === 0 ? (
          <div className="p-5 text-sm text-slate-500">
            Citations from service manuals and maintenance logs will appear here after running the pipeline.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {evidence.map((item) => {
              const isOpen =
                expandedMachine === item.machine_id || expandedMachine === null;
              return (
                <div key={item.machine_id}>
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedMachine(
                        expandedMachine === item.machine_id ? "" : item.machine_id,
                      )
                    }
                    className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    <div className="flex items-baseline gap-2 min-w-0">
                      <span className="font-mono text-sm font-medium text-slate-900 whitespace-nowrap">
                        Machine {item.machine_id}
                      </span>
                      <span className="text-xs text-slate-500 truncate">
                        · {item.action} · {item.citations.length} citations
                      </span>
                    </div>
                    {isOpen ? (
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                  </button>

                  {isOpen && (
                    <div className="px-5 pb-4 space-y-3">
                      {item.citations.map((cite) => (
                        <div key={cite.id} className="text-xs leading-relaxed text-slate-600">
                          <div className="flex items-baseline gap-2 text-slate-900 font-medium mb-0.5">
                            <span className="font-mono text-blue-700">[{cite.id}]</span>
                            <span>{cite.source}</span>
                          </div>
                          <p>{cite.quote}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

import type { InfeasibleItem, MLOutputItem, MaintenanceWindow, PlanAction, PlanItem } from "../types";

interface ScheduleTableProps {
  plan: PlanItem[];
  infeasible: InfeasibleItem[];
  mlOutput: MLOutputItem[];
  windows: MaintenanceWindow[];
  loading: boolean;
}

const ACTION_STYLE: Record<PlanAction, { label: string; className: string }> = {
  repair: { label: "Repair", className: "text-emerald-700 font-semibold" },
  inspect: { label: "Inspect", className: "text-amber-700 font-semibold" },
  escalate: { label: "Escalate", className: "text-red-700 font-semibold" },
  defer: { label: "Defer", className: "text-slate-600 font-medium" },
};

export function ScheduleTable({
  plan,
  infeasible,
  mlOutput,
  windows,
  loading,
}: ScheduleTableProps) {
  const windowById = new Map(windows.map((w) => [w.id, w.label]));
  const mlById = new Map(mlOutput.map((m) => [m.machine_id, m]));

  if (loading && plan.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">Maintenance Schedule</h2>
        </div>
        <div className="p-5 space-y-3">
          {[1, 2, 3].map((row) => (
            <div key={row} className="h-9 bg-slate-100 rounded animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 className="text-sm font-semibold text-slate-900">Maintenance Schedule</h2>
          <span className="text-xs text-slate-500 tabular-nums">
            {plan.length} machines scheduled
          </span>
        </div>

        {plan.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-slate-500">
            No schedule computed yet. Run the pipeline or solve a scenario to view recommendations.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4 whitespace-nowrap">Machine</th>
                  <th className="py-2.5 px-4 whitespace-nowrap text-right">Risk</th>
                  <th className="py-2.5 px-4 whitespace-nowrap text-right">RUL</th>
                  <th className="py-2.5 px-4 whitespace-nowrap text-right">Confidence</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Action</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Window</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Part</th>
                  <th className="py-2.5 px-4 whitespace-nowrap">Technician</th>
                  <th className="py-2.5 px-4">Decision Rationale</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {plan.map((item) => {
                  const ml = mlById.get(item.machine_id);
                  const actionMeta = ACTION_STYLE[item.action];
                  const winLabel = item.window ? windowById.get(item.window) : null;
                  return (
                    <tr key={item.machine_id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 px-4 font-mono font-medium text-slate-900 whitespace-nowrap">
                        {item.machine_id}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-700 whitespace-nowrap">
                        {ml ? ml.risk_score.toFixed(2) : "—"}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-700 whitespace-nowrap">
                        {ml ? `${ml.rul_hours}h` : "—"}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-right text-slate-700 whitespace-nowrap">
                        {ml ? ml.confidence.toFixed(2) : "—"}
                      </td>
                      <td className={`py-2.5 px-4 whitespace-nowrap ${actionMeta.className}`}>
                        {actionMeta.label}
                        {item.needs_manual_inspection ? " · Check" : ""}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                        {item.window ? (
                          <span>
                            <span className="font-mono text-slate-900">{item.window}</span>
                            {winLabel ? <span className="text-slate-500"> · {winLabel}</span> : null}
                          </span>
                        ) : (
                          <span className="text-slate-400">None</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                        {item.part ?? <span className="text-slate-400">—</span>}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                        {item.technician ?? <span className="text-slate-400">Unassigned</span>}
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 min-w-[260px]">{item.reason}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {infeasible.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
            <h3 className="text-sm font-semibold text-slate-900">Blocked Repair Constraints</h3>
            <span className="text-xs text-slate-500 tabular-nums">
              {infeasible.length} blocked
            </span>
          </div>
          <ul className="divide-y divide-slate-200">
            {infeasible.map((item) => (
              <li
                key={item.machine_id}
                className="px-5 py-3 flex flex-wrap items-baseline justify-between gap-2 text-sm"
              >
                <div className="flex items-baseline gap-2">
                  <span className="font-mono font-medium text-slate-900">
                    Machine {item.machine_id}
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-600">Attempted {item.attempted}</span>
                </div>
                <span className="text-red-700 font-medium">{item.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export interface MLOutputItem {
  machine_id: string;
  risk_score: number;
  rul_hours: number;
  confidence: number;
}

export interface MachineResource {
  criticality: number;
  repair_min: number;
  inspect_min: number;
  part: string;
}

export interface Technician {
  name: string;
  free_windows: string[];
}

export interface MaintenanceWindow {
  id: string;
  label: string;
  capacity_min: number;
  delay_h: number;
  downtime_rate: number;
}

export interface Resources {
  machines: Record<string, MachineResource>;
  parts: Record<string, number>;
  technicians: Technician[];
  windows: MaintenanceWindow[];
}

export interface Scenario {
  ml_output: MLOutputItem[];
  resources: Resources;
}

export type PlanAction = "repair" | "inspect" | "defer" | "escalate";

export interface PlanItem {
  machine_id: string;
  action: PlanAction;
  window: string | null;
  part: string | null;
  technician: string | null;
  reason: string;
  needs_manual_inspection: boolean;
}

export interface InfeasibleItem {
  machine_id: string;
  attempted: string;
  reason: string;
}

export interface ScenarioMetrics {
  downtime_min: number;
  unplanned_high_risk: number;
  infeasible_recommendations: number;
  residual_risk: number;
}

export interface PlanResponse {
  status: "OPTIMAL" | "FALLBACK";
  baseline: string[];
  plan: PlanItem[];
  infeasible: InfeasibleItem[];
  metrics: {
    plan: ScenarioMetrics;
    baseline: ScenarioMetrics;
  };
}

export interface Citation {
  id: string;
  source: string;
  quote: string;
}

export interface PlanItemWithCitations extends PlanItem {
  citations: Citation[];
}

export interface ParseResult {
  parsed: {
    parts: Record<string, number>;
    technicians: Technician[];
  };
  source: "llm" | "rules";
  llm_notice?: string;
}

export interface PipelineResponse {
  parsed: ParseResult | null;
  resources_used: Resources;
  plan_result: PlanResponse;
  work_order: string;
  source: "llm" | "template";
  evidence: PlanItemWithCitations[];
  llm_notice?: string;
}

export interface AgentHealth {
  ok: boolean;
  llm: boolean;
  provider?: "gemini" | "groq" | "offline";
  model: string;
  quota_exhausted?: boolean;
  notice?: string | null;
}

export interface EndpointMeta {
  method: string;
  path: string;
  description: string;
}

export interface ApiInfoResponse {
  ok: boolean;
  service: string;
  endpoints: EndpointMeta[];
}

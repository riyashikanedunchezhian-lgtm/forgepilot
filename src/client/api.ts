import type {
  AgentHealth,
  ApiInfoResponse,
  ParseResult,
  PipelineResponse,
  PlanResponse,
  Scenario,
} from "./types";

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`Invalid response from server (${res.status})`);
  }

  if (!res.ok) {
    const detail = (data as { detail?: unknown })?.detail;
    if (Array.isArray(detail) && detail.length > 0) {
      const msg = detail
        .map((d) => (typeof d === "object" && d && "message" in d ? String(d.message) : String(d)))
        .join("; ");
      throw new Error(msg);
    }
    if (typeof detail === "string") {
      throw new Error(detail);
    }
    throw new Error(`Request failed with status ${res.status}`);
  }

  return data as T;
}

export function fetchDemo(): Promise<Scenario> {
  return requestJson<Scenario>("/demo");
}

export function fetchWhatIf(): Promise<Record<string, Scenario>> {
  return requestJson<Record<string, Scenario>>("/demo/whatif");
}

export function fetchScenarios(): Promise<Record<string, Scenario>> {
  return requestJson<Record<string, Scenario>>("/scenarios");
}

export function fetchHealth(): Promise<{ ok: boolean }> {
  return requestJson<{ ok: boolean }>("/health");
}

export function fetchAgentHealth(): Promise<AgentHealth> {
  return requestJson<AgentHealth>("/p3/health");
}

export function fetchApiInfo(): Promise<ApiInfoResponse> {
  return requestJson<ApiInfoResponse>("/api/info");
}

export function postParse(text: string): Promise<ParseResult> {
  return requestJson<ParseResult>("/parse", {
    method: "POST",
    body: JSON.stringify({ text }),
  });
}

export function postPlan(scenario: Scenario): Promise<PlanResponse> {
  return requestJson<PlanResponse>("/plan", {
    method: "POST",
    body: JSON.stringify(scenario),
  });
}

export function postPipeline(text: string, scenario?: Scenario | null): Promise<PipelineResponse> {
  return requestJson<PipelineResponse>("/pipeline", {
    method: "POST",
    body: JSON.stringify({
      text,
      scenario: scenario ?? null,
    }),
  });
}

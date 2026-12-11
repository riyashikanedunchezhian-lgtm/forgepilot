export interface MLOutputItemData {
  machine_id: string;
  risk_score: number;
  rul_hours: number;
  confidence: number;
}

export interface MachineResourceData {
  criticality: number;
  repair_min: number;
  inspect_min: number;
  part: string;
}

export interface TechnicianData {
  name: string;
  free_windows: string[];
}

export interface WindowData {
  id: string;
  label: string;
  capacity_min: number;
  delay_h: number;
  downtime_rate: number;
}

export interface ResourcesData {
  machines: Record<string, MachineResourceData>;
  parts: Record<string, number>;
  technicians: TechnicianData[];
  windows: WindowData[];
}

export interface ScenarioData {
  ml_output: MLOutputItemData[];
  resources: ResourcesData;
}

export const BASE_SCENARIO: ScenarioData = {
  ml_output: [
    { machine_id: "A", risk_score: 0.9, rul_hours: 48, confidence: 0.9 },
    { machine_id: "B", risk_score: 0.55, rul_hours: 200, confidence: 0.8 },
    { machine_id: "C", risk_score: 0.7, rul_hours: 96, confidence: 0.75 },
  ],
  resources: {
    machines: {
      A: { criticality: 9, repair_min: 120, inspect_min: 30, part: "motor" },
      B: { criticality: 5, repair_min: 90, inspect_min: 30, part: "bearing" },
      C: { criticality: 7, repair_min: 120, inspect_min: 30, part: "motor" },
    },
    parts: { motor: 1, bearing: 2 },
    technicians: [{ name: "Ramesh", free_windows: ["W1", "W2", "W3"] }],
    windows: [
      { id: "W1", label: "Today 18:00", capacity_min: 150, delay_h: 4, downtime_rate: 2 },
      { id: "W2", label: "Tomorrow 06:00", capacity_min: 60, delay_h: 16, downtime_rate: 1 },
      { id: "W3", label: "Sunday", capacity_min: 240, delay_h: 72, downtime_rate: 1 },
    ],
  },
};

function cloneScenario(src: ScenarioData): ScenarioData {
  return structuredClone(src);
}

function variantTechOnlyW3(): ScenarioData {
  const data = cloneScenario(BASE_SCENARIO);
  data.resources.technicians = [{ name: "Ramesh", free_windows: ["W3"] }];
  return data;
}

function variantNoTechnicians(): ScenarioData {
  const data = cloneScenario(BASE_SCENARIO);
  data.resources.technicians = [];
  return data;
}

function variantNoMotorStock(): ScenarioData {
  const data = cloneScenario(BASE_SCENARIO);
  data.resources.parts.motor = 0;
  return data;
}

function variantLowConfidence(): ScenarioData {
  const data = cloneScenario(BASE_SCENARIO);
  for (const item of data.ml_output) {
    if (item.machine_id === "B") {
      item.confidence = 0.4;
    }
  }
  return data;
}

export const LOW_CONFIDENCE: ScenarioData = variantLowConfidence();

export const WHATIF_SCENARIOS: Record<string, ScenarioData> = {
  tech_only_w3: variantTechOnlyW3(),
  no_technicians: variantNoTechnicians(),
  no_motor_stock: variantNoMotorStock(),
  low_confidence: LOW_CONFIDENCE,
};

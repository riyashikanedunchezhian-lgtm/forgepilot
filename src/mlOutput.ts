import type { MLOutputItemData, ScenarioData } from "./demoData.js";
import { BASE_SCENARIO as DEMO_BASE } from "./demoData.js";

export const BASE_ML_SCENARIO: MLOutputItemData[] = [
  { machine_id: "A", risk_score: 0.9, rul_hours: 48.0, confidence: 0.9 },
  { machine_id: "B", risk_score: 0.55, rul_hours: 200.0, confidence: 0.8 },
  { machine_id: "C", risk_score: 0.7, rul_hours: 96.0, confidence: 0.75 },
];

export const LOW_CONFIDENCE_VARIANT: MLOutputItemData[] = BASE_ML_SCENARIO.map((item) =>
  item.machine_id !== "B" ? item : { ...item, confidence: 0.4 },
);

export const TIGHT_RUL_VARIANT: MLOutputItemData[] = BASE_ML_SCENARIO.map((item) =>
  item.machine_id !== "C" ? item : { ...item, rul_hours: 10.0 },
);

export class ToyPredictor {
  private readonly vibWeight = 0.6;
  private readonly tempWeight = 0.4;

  predictMachine(
    vibrationG: number,
    tempC: number,
    operatingHours: number,
  ): Omit<MLOutputItemData, "machine_id"> {
    const rawRisk = vibrationG * this.vibWeight + tempC * this.tempWeight;
    const riskScore = Math.min(Math.max(Math.round(rawRisk * 100) / 100, 0.0), 1.0);

    const baseRul = Math.max(0.0, 300.0 - riskScore * 280.0);
    const rulHours = Math.round(baseRul * 10) / 10;

    const noise = (operatingHours % 10) / 100.0;
    const confidence =
      Math.round(Math.min(Math.max(0.95 - noise - riskScore * 0.2, 0.1), 0.99) * 100) / 100;

    return {
      risk_score: riskScore,
      rul_hours: rulHours,
      confidence,
    };
  }
}

export function getToyModelPredictions(): MLOutputItemData[] {
  const predictor = new ToyPredictor();
  const sensors: Record<string, { vibrationG: number; tempC: number; operatingHours: number }> = {
    A: { vibrationG: 0.95, tempC: 0.82, operatingHours: 4200 },
    B: { vibrationG: 0.5, tempC: 0.625, operatingHours: 1200 },
    C: { vibrationG: 0.75, tempC: 0.625, operatingHours: 2800 },
  };

  return Object.entries(sensors).map(([machineId, data]) => ({
    machine_id: machineId,
    ...predictor.predictMachine(data.vibrationG, data.tempC, data.operatingHours),
  }));
}

export const ML_SCENARIOS: Record<string, ScenarioData> = {
  base: { ml_output: BASE_ML_SCENARIO, resources: DEMO_BASE.resources },
  low_confidence: { ml_output: LOW_CONFIDENCE_VARIANT, resources: DEMO_BASE.resources },
  tight_rul: { ml_output: TIGHT_RUL_VARIANT, resources: DEMO_BASE.resources },
  toy_model: { ml_output: getToyModelPredictions(), resources: DEMO_BASE.resources },
};

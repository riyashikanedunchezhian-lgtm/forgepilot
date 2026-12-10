"""
ML Output Module for ForgePilot AI

Demonstrates predictive maintenance scenarios for 3 machines (A, B, C):
- BASE_SCENARIO: High risk (A), moderate risk (B), elevated risk (C).
- LOW_CONFIDENCE_VARIANT: Machine B confidence drops to 0.40 -> triggers 'needs_manual_inspection'.
- TIGHT_RUL_VARIANT: Machine C RUL drops to 10 hours -> triggers infeasible delay windows (>4h).
"""

from typing import List, Dict, Any

# Base ML output list for machines A, B, and C
BASE_SCENARIO: List[Dict[str, Any]] = [
    {
        "machine_id": "A",
        "risk_score": 0.90,
        "rul_hours": 48.0,
        "confidence": 0.90
    },
    {
        "machine_id": "B",
        "risk_score": 0.55,
        "rul_hours": 200.0,
        "confidence": 0.80
    },
    {
        "machine_id": "C",
        "risk_score": 0.70,
        "rul_hours": 96.0,
        "confidence": 0.75
    }
]

# Variant 1: Low Confidence on Machine B
# Demotes machine B confidence below 0.60 to trigger 'needs_manual_inspection' flag
LOW_CONFIDENCE_VARIANT: List[Dict[str, Any]] = [
    item if item["machine_id"] != "B" else {**item, "confidence": 0.40}
    for item in BASE_SCENARIO
]

# Variant 2: Tight RUL on Machine C
# Reduces Machine C RUL to 10 hours so repair windows > 4h become infeasible
TIGHT_RUL_VARIANT: List[Dict[str, Any]] = [
    item if item["machine_id"] != "C" else {**item, "rul_hours": 10.0}
    for item in BASE_SCENARIO
]


class ToyPredictor:
    """
    A lightweight, pure-Python pseudo-ML model that derives risk_score,
    rul_hours, and confidence from raw synthetic sensor inputs.

    Used to justify the values in a pitch as 'model-derived'.
    """
    def __init__(self):
        # Pseudo weights for heuristic scoring
        self.vib_weight = 0.6
        self.temp_weight = 0.4

    def predict_machine(self, vibration_g: float, temp_c: float, operating_hours: float) -> Dict[str, Any]:
        """
        Derives ML metrics using simple weighted formulas.
        - vibration_g: normalized 0-1 (e.g. 0.8 is high)
        - temp_c: normalized 0-1 (e.g. 0.7 is 85C)
        - operating_hours: total hours run
        """
        # Calculate risk score (0.0 - 1.0)
        raw_risk = (vibration_g * self.vib_weight) + (temp_c * self.temp_weight)
        risk_score = min(max(round(raw_risk, 2), 0.0), 1.0)

        # Calculate RUL hours based on risk severity
        # High risk -> lower RUL
        base_rul = max(0.0, 300.0 - (risk_score * 280.0))
        rul_hours = round(base_rul, 1)

        # Calculate confidence (higher variance/noise -> lower confidence)
        # Using a deterministic pseudo-confidence for the demo
        noise = (operating_hours % 10) / 100.0
        confidence = round(min(max(0.95 - noise - (risk_score * 0.2), 0.1), 0.99), 2)

        return {
            "risk_score": risk_score,
            "rul_hours": rul_hours,
            "confidence": confidence
        }

def get_toy_model_predictions() -> List[Dict[str, Any]]:
    """Helper to generate predictions using the ToyPredictor for the 3 demo machines."""
    predictor = ToyPredictor()

    # Synthetic sensor data engineered to roughly hit the BASE_SCENARIO target profile
    sensors = {
        "A": {"vibration_g": 0.95, "temp_c": 0.82, "operating_hours": 4200},  # High risk
        "B": {"vibration_g": 0.50, "temp_c": 0.625, "operating_hours": 1200}, # Moderate risk
        "C": {"vibration_g": 0.75, "temp_c": 0.625, "operating_hours": 2800}, # High-ish risk
    }

    output = []
    for m_id, data in sensors.items():
        preds = predictor.predict_machine(**data)
        output.append({"machine_id": m_id, **preds})
    return output

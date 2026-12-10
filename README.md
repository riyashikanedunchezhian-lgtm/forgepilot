# ForgePilot ML Scenarios

This directory contains the machine learning output layer for the ForgePilot AI predictive-maintenance demo. These scenarios are designed to exercise specific logic in the optimizer service.

## Scenarios

### 1. `base` (Standard High Risk)
- **Machine A**: High risk (0.90), high confidence. Clearly needs repair within the 48h RUL window.
- **Machine B**: Moderate risk (0.55), but enough RUL (200h) to wait.
- **Machine C**: High-ish risk (0.70), moderate RUL (96h).

### 2. `low_confidence` (Manual Inspection)
- Same as base, but **Machine B's confidence is dropped to 0.40**.
- **Demonstrates**: Triggering the `needs_manual_inspection` path in the optimizer. This allows an inspection action even if the risk score doesn't strictly mandate a repair.

### 3. `tight_rul` (Infeasible Windows)
- Same as base, but **Machine C's RUL is dropped to 10 hours**.
- **Demonstrates**: Making future repair windows (16h, 72h) infeasible. Only the immediate 4h window (`W1`) remains a valid option for Machine C, forcing a priority decision.

### 4. `toy_model` (Model-Derived)
- Uses a weighted scoring function (see `ToyPredictor` in `ml_output.py`) to derive risk and RUL from synthetic sensor inputs (vibration, temperature).
- **Demonstrates**: How raw telemetry data translates into the model metrics used by the optimizer.

## How to Run

Generate the base scenario payload:
```bash
python generate_ml_output.py
```

Generate a specific variant:
```bash
python generate_ml_output.py --scenario low_confidence
```

Piping directly to the optimizer:
```bash
python generate_ml_output.py --scenario tight_rul | curl -X POST http://localhost:8000/plan -H "Content-Type: application/json" -d @-
```

## Formats
- `--format full`: (Default) Full `PlanRequest` JSON including `ml_output` and `resources`.
- `--format wrapper`: Just `{"ml_output": [...]}`.
- `--format list`: Raw list `[...]`.

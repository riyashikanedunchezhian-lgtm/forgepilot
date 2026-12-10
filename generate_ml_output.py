import argparse
import json
import sys
from pathlib import Path
from typing import Dict, Any, List

_BACKEND_DIR = str(Path(__file__).resolve().parent / "backend")
if _BACKEND_DIR not in sys.path:
    sys.path.append(_BACKEND_DIR)

try:
    from ml_output import (
        BASE_SCENARIO,
        LOW_CONFIDENCE_VARIANT,
        TIGHT_RUL_VARIANT,
        get_toy_model_predictions,
    )
except ImportError:
    from forgepilot.ml_output import (
        BASE_SCENARIO,
        LOW_CONFIDENCE_VARIANT,
        TIGHT_RUL_VARIANT,
        get_toy_model_predictions,
    )

try:
    from demo_data import BASE_SCENARIO as DEMO_BASE
    DEFAULT_RESOURCES = DEMO_BASE.get("resources", {})
except ImportError:
    try:
        from forgepilot.demo_data import BASE_SCENARIO as DEMO_BASE
        DEFAULT_RESOURCES = DEMO_BASE.get("resources", {})
    except ImportError:
        # Fallback default resources matching demo requirements
        DEFAULT_RESOURCES = {
            "machines": {
                "A": {"criticality": 9, "repair_min": 120, "inspect_min": 30, "part": "motor"},
                "B": {"criticality": 5, "repair_min": 90, "inspect_min": 30, "part": "bearing"},
                "C": {"criticality": 7, "repair_min": 120, "inspect_min": 30, "part": "motor"},
            },
            "parts": {"motor": 1, "bearing": 2},
            "technicians": [
                {"name": "Ramesh", "free_windows": ["W1", "W2", "W3"]},
            ],
            "windows": [
                {"id": "W1", "label": "Today 18:00", "capacity_min": 150, "delay_h": 4, "downtime_rate": 2},
                {"id": "W2", "label": "Tomorrow 06:00", "capacity_min": 60, "delay_h": 16, "downtime_rate": 1},
                {"id": "W3", "label": "Sunday", "capacity_min": 240, "delay_h": 72, "downtime_rate": 1},
            ],
        }

SCENARIOS: Dict[str, List[Dict[str, Any]]] = {
    "base": BASE_SCENARIO,
    "low_confidence": LOW_CONFIDENCE_VARIANT,
    "tight_rul": TIGHT_RUL_VARIANT,
    "toy_model": get_toy_model_predictions(),
}

def main():
    parser = argparse.ArgumentParser(description="Generate ML output JSON scenarios for ForgePilot AI.")
    parser.add_argument(
        "--scenario",
        choices=["base", "low_confidence", "tight_rul", "toy_model", "all"],
        default="base",
        help="Scenario to generate (default: base)"
    )
    parser.add_argument(
        "--format",
        choices=["full", "wrapper", "list"],
        default="full",
        help="Output format: 'full' (complete PlanRequest payload), 'wrapper' ({'ml_output': [...]}), 'list' ([...])"
    )

    args = parser.parse_args()

    if args.scenario == "all":
        output = {}
        for name, ml_list in SCENARIOS.items():
            if args.format == "list":
                output[name] = ml_list
            elif args.format == "wrapper":
                output[name] = {"ml_output": ml_list}
            else:
                output[name] = {"ml_output": ml_list, "resources": DEFAULT_RESOURCES}
        print(json.dumps(output, indent=2))
    else:
        ml_list = SCENARIOS[args.scenario]
        if args.format == "list":
            payload = ml_list
        elif args.format == "wrapper":
            payload = {"ml_output": ml_list}
        else:
            payload = {"ml_output": ml_list, "resources": DEFAULT_RESOURCES}

        print(json.dumps(payload, indent=2))

if __name__ == "__main__":
    main()

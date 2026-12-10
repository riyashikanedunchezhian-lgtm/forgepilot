from copy import deepcopy

BASE_SCENARIO = {
    "ml_output": [
        {"machine_id": "A", "risk_score": 0.90, "rul_hours": 48, "confidence": 0.90},
        {"machine_id": "B", "risk_score": 0.55, "rul_hours": 200, "confidence": 0.80},
        {"machine_id": "C", "risk_score": 0.70, "rul_hours": 96, "confidence": 0.75},
    ],
    "resources": {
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
    },
}


def _variant_tech_only_w3() -> dict:
    data = deepcopy(BASE_SCENARIO)
    data["resources"]["technicians"] = [
        {"name": "Ramesh", "free_windows": ["W3"]},
    ]
    return data


def _variant_no_technicians() -> dict:
    data = deepcopy(BASE_SCENARIO)
    data["resources"]["technicians"] = []
    return data


def _variant_no_motor_stock() -> dict:
    data = deepcopy(BASE_SCENARIO)
    data["resources"]["parts"]["motor"] = 0
    return data


def _variant_low_confidence() -> dict:
    data = deepcopy(BASE_SCENARIO)
    for item in data["ml_output"]:
        if item["machine_id"] == "B":
            item["confidence"] = 0.40
    return data


LOW_CONFIDENCE = _variant_low_confidence()

WHATIF_SCENARIOS = {
    "tech_only_w3": _variant_tech_only_w3(),
    "no_technicians": _variant_no_technicians(),
    "no_motor_stock": _variant_no_motor_stock(),
    "low_confidence": LOW_CONFIDENCE,
}

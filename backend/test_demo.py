from copy import deepcopy
from fastapi.testclient import TestClient

try:
    from . import main, optimizer
    from .demo_data import BASE_SCENARIO, LOW_CONFIDENCE, WHATIF_SCENARIOS
except ImportError:
    import main
    import optimizer
    from demo_data import BASE_SCENARIO, LOW_CONFIDENCE, WHATIF_SCENARIOS

client = TestClient(main.app)


def _plan_map(result: dict) -> dict[str, dict]:
    return {item["machine_id"]: item for item in result["plan"]}


def _infeasible_map(result: dict) -> dict[str, dict]:
    return {item["machine_id"]: item for item in result["infeasible"]}


def _window_minutes(result: dict, resources: dict, window_id: str) -> int:
    machines = resources["machines"]
    total = 0
    for item in result["plan"]:
        if item["window"] != window_id:
            continue
        m_res = machines[item["machine_id"]]
        if item["action"] == "repair":
            total += m_res["repair_min"]
        elif item["action"] == "inspect":
            total += m_res["inspect_min"]
    return total


def _assert_technician_and_reasons(result: dict) -> None:
    for item in result["plan"]:
        assert isinstance(item["reason"], str) and len(item["reason"]) > 0
        if item["action"] in ("repair", "inspect"):
            assert item["technician"] == "Ramesh"
        else:
            assert item["technician"] is None


def test_health_and_demo_endpoints():
    resp = client.get("/health")
    assert resp.status_code == 200
    assert resp.json() == {"ok": True}

    demo_resp = client.get("/demo")
    assert demo_resp.status_code == 200
    assert demo_resp.json() == BASE_SCENARIO

    whatif_resp = client.get("/demo/whatif")
    assert whatif_resp.status_code == 200
    assert whatif_resp.json() == WHATIF_SCENARIOS
    assert "low_confidence" in whatif_resp.json()


def test_base_scenario():
    resp = client.post("/plan", json=BASE_SCENARIO)
    assert resp.status_code == 200
    data = resp.json()

    assert data["status"] == "OPTIMAL"
    assert data["baseline"] == ["A", "C", "B"]

    plan = _plan_map(data)
    assert plan["A"]["action"] == "repair"
    assert plan["A"]["window"] == "W1"
    assert plan["A"]["part"] == "motor"
    assert plan["A"]["technician"] == "Ramesh"
    assert "Repair:" in plan["A"]["reason"]

    assert plan["B"]["action"] == "inspect"
    assert plan["B"]["window"] is not None
    assert plan["B"]["part"] is None
    assert plan["B"]["technician"] == "Ramesh"

    assert plan["C"]["action"] == "inspect"
    assert plan["C"]["window"] == "W1"
    assert plan["C"]["part"] is None
    assert plan["C"]["technician"] == "Ramesh"
    assert "motor allocated to Machine A" in plan["C"]["reason"]

    infeasible = _infeasible_map(data)
    assert "C" in infeasible
    assert infeasible["C"]["attempted"] == "repair"
    assert infeasible["C"]["reason"] == "only 1 motor in stock, allocated to Machine A"
    assert "B" not in infeasible

    assert _window_minutes(data, BASE_SCENARIO["resources"], "W1") <= 150

    assert data["metrics"] == {
        "plan": {
            "downtime_min": 180,
            "unplanned_high_risk": 0,
            "infeasible_recommendations": 0,
            "residual_risk": 0.625,
        },
        "baseline": {
            "downtime_min": 210,
            "unplanned_high_risk": 1,
            "infeasible_recommendations": 1,
            "residual_risk": 0.7,
        },
    }
    for m_id in ("A", "B", "C"):
        assert plan[m_id]["needs_manual_inspection"] is False
    _assert_technician_and_reasons(data)


def test_whatif_tech_only_w3():
    payload = WHATIF_SCENARIOS["tech_only_w3"]
    resp = client.post("/plan", json=payload)
    assert resp.status_code == 200
    data = resp.json()

    assert data["status"] == "OPTIMAL"
    plan = _plan_map(data)
    assert plan["A"]["action"] == "escalate"
    assert plan["A"]["window"] is None
    assert plan["A"]["technician"] is None
    assert plan["B"]["action"] == "inspect"
    assert plan["B"]["window"] == "W3"
    assert plan["C"]["action"] == "inspect"
    assert plan["C"]["window"] == "W3"
    _assert_technician_and_reasons(data)


def test_whatif_no_technicians():
    payload = WHATIF_SCENARIOS["no_technicians"]
    resp = client.post("/plan", json=payload)
    assert resp.status_code == 200
    data = resp.json()

    assert data["status"] == "OPTIMAL"
    plan = _plan_map(data)
    for m_id in ("A", "B", "C"):
        assert plan[m_id]["action"] == "escalate"
        assert plan[m_id]["window"] is None
        assert plan[m_id]["part"] is None
        assert plan[m_id]["technician"] is None
    assert data["metrics"]["plan"] == {
        "downtime_min": 0,
        "unplanned_high_risk": 3,
        "infeasible_recommendations": 0,
        "residual_risk": 2.15,
    }
    assert data["metrics"]["baseline"] == {
        "downtime_min": 0,
        "unplanned_high_risk": 3,
        "infeasible_recommendations": 3,
        "residual_risk": 2.15,
    }


def test_whatif_no_motor_stock():
    payload = WHATIF_SCENARIOS["no_motor_stock"]
    resp = client.post("/plan", json=payload)
    assert resp.status_code == 200
    data = resp.json()

    assert data["status"] == "OPTIMAL"
    plan = _plan_map(data)
    assert plan["A"]["action"] == "escalate"
    assert plan["C"]["action"] == "inspect"

    infeasible = _infeasible_map(data)
    assert infeasible["A"]["reason"] == "no spare motor in stock"
    assert infeasible["C"]["reason"] == "no spare motor in stock"
    _assert_technician_and_reasons(data)


def test_low_confidence_scenario():
    resp = client.post("/plan", json=LOW_CONFIDENCE)
    assert resp.status_code == 200
    data = resp.json()

    assert data["status"] == "OPTIMAL"
    plan = _plan_map(data)
    assert plan["B"]["action"] != "defer"
    assert plan["B"]["needs_manual_inspection"] is True
    assert plan["A"]["needs_manual_inspection"] is False
    assert plan["C"]["needs_manual_inspection"] is False
    assert "low" in plan["B"]["reason"].lower()
    assert "confidence" in plan["B"]["reason"].lower()
    _assert_technician_and_reasons(data)


def test_missing_machine_returns_422():
    payload = deepcopy(BASE_SCENARIO)
    payload["ml_output"].append(
        {"machine_id": "M99", "risk_score": 0.65, "rul_hours": 30, "confidence": 0.85}
    )
    resp = client.post("/plan", json=payload)
    assert resp.status_code == 422
    assert "M99" in resp.text


def test_fallback_when_optimizer_raises(monkeypatch):
    def boom(*args, **kwargs):
        raise RuntimeError("solver crashed")

    monkeypatch.setattr(optimizer, "solve", boom)
    resp = client.post("/plan", json=BASE_SCENARIO)
    assert resp.status_code == 200
    data = resp.json()

    assert data["status"] == "FALLBACK"
    assert data["baseline"] == ["A", "C", "B"]
    assert len(data["plan"]) == 3
    plan = _plan_map(data)
    assert plan["A"]["action"] == "repair"
    assert plan["A"]["window"] == "W1"
    assert plan["A"]["part"] == "motor"
    assert _window_minutes(data, BASE_SCENARIO["resources"], "W1") <= 150
    _assert_technician_and_reasons(data)


def test_fallback_when_cpsat_raises(monkeypatch):
    def boom(*args, **kwargs):
        raise RuntimeError("CP-SAT internal error")

    monkeypatch.setattr(optimizer.cp_model.CpSolver, "Solve", boom)
    resp = client.post("/plan", json=BASE_SCENARIO)
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "FALLBACK"
    assert len(data["plan"]) == 3
    _assert_technician_and_reasons(data)


def test_unified_agent_routes_on_main(monkeypatch):
    monkeypatch.setenv("FORGEPILOT_OFFLINE", "1")
    p3 = client.get("/p3/health")
    assert p3.status_code == 200
    assert p3.json()["ok"] is True

    parsed = client.post("/parse", json={"text": "2 spare bearings, Ramesh free Sunday"})
    assert parsed.status_code == 200
    assert parsed.json()["parsed"]["parts"] == {"bearing": 2}

    pipe = client.post("/pipeline", json={"text": ""})
    assert pipe.status_code == 200
    assert "work_order" in pipe.json()

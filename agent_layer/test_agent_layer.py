import os
os.environ["FORGEPILOT_OFFLINE"] = "1"
from fastapi.testclient import TestClient
from agent_layer.api import app
from agent_layer.parser import rule_parse

W = [{"id": "W1", "label": "Today 18:00"}, {"id": "W2", "label": "Tomorrow 06:00"}, {"id": "W3", "label": "Sunday"}]
c = TestClient(app)


def test_parse_example():
    r = c.post("/parse", json={"text": "2 spare bearings, Ramesh free Sunday"}).json()
    assert r["parsed"]["parts"] == {"bearing": 2}
    assert r["parsed"]["technicians"] == [{"name": "Ramesh", "free_windows": ["W3"]}]


def test_parse_no_motor_leave():
    p = rule_parse("No spare motor. Ramesh is on leave", W)
    assert p["parts"]["motor"] == 0 and p["technicians"][0]["free_windows"] == []


def test_pipeline_base():
    r = c.post("/pipeline", json={"text": ""}).json()
    assert r["plan_result"]["status"] in ("OPTIMAL", "FALLBACK")
    assert "Machine A" in r["work_order"] and r["evidence"][0]["citations"]


def test_pipeline_whatif_sunday_only():
    r = c.post("/pipeline", json={"text": "1 motor, 2 bearings, Ramesh free Sunday"}).json()
    acts = {p["machine_id"]: p["action"] for p in r["plan_result"]["plan"]}
    assert acts["A"] == "escalate"
    assert "ESCALATE" in r["work_order"].upper()

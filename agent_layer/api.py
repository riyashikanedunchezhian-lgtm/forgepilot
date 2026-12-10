"""Agent layer API. Run from repo root:  uvicorn agent_layer.api:app --port 8001 --reload"""
import sys
from pathlib import Path

_ROOT = Path(__file__).resolve().parent.parent
for _path in (str(_ROOT), str(_ROOT / "backend")):
    if _path not in sys.path:
        sys.path.insert(0, _path)

from fastapi import APIRouter, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

import fallback
import optimizer
from demo_data import BASE_SCENARIO

from . import llm, parser, reporter

router = APIRouter()


class ParseIn(BaseModel):
    text: str


class PipelineIn(BaseModel):
    text: str = ""            # supervisor note; empty = use base scenario untouched
    scenario: dict | None = None  # optional full scenario from the ML or optimizer side (ml_output + resources)


def _solve(ml_output, resources):
    try:
        return optimizer.solve(ml_output, resources)
    except Exception:
        return fallback.solve(ml_output, resources)


@router.get("/p3/health")
def health():
    return {"ok": True, "llm": llm.available(), "model": llm.MODEL}


@router.post("/parse")
def parse(body: ParseIn):
    windows = BASE_SCENARIO["resources"]["windows"]
    return parser.parse_text(body.text, windows)


@router.post("/pipeline")
def pipeline(body: PipelineIn):
    """text (+optional scenario) -> parse -> optimize -> evidence -> work order. One call for the UI."""
    base = body.scenario or BASE_SCENARIO
    resources = base["resources"]
    parsed = None
    if body.text.strip():
        parsed = parser.parse_text(body.text, resources["windows"])
        resources = parser.apply_to_resources(resources, parsed["parsed"])
    plan = _solve(base["ml_output"], resources)
    report = reporter.write_work_order(plan, resources["windows"])
    return {"parsed": parsed, "resources_used": resources, "plan_result": plan, **report}


app = FastAPI(title="ForgePilot Agent Layer (Parser + RAG + Reporter)")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
app.include_router(router)

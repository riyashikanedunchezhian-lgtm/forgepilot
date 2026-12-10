import os
import sys
from pathlib import Path
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

_REPO_ROOT = str(Path(__file__).resolve().parent.parent)
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

try:
    from . import fallback, optimizer
    from .demo_data import BASE_SCENARIO, WHATIF_SCENARIOS
    from .schemas import PlanRequest, PlanResponse
except ImportError:
    import fallback
    import optimizer
    from demo_data import BASE_SCENARIO, WHATIF_SCENARIOS
    from schemas import PlanRequest, PlanResponse

app = FastAPI(title="ForgePilot AI Decision Layer")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

try:
    from agent_layer.api import router as agent_router

    app.include_router(agent_router)
except ImportError:
    pass


@app.get("/health")
def health() -> dict:
    return {"ok": True}


@app.get("/demo")
def get_demo() -> dict:
    return BASE_SCENARIO


@app.get("/demo/whatif")
def get_demo_whatif() -> dict:
    return WHATIF_SCENARIOS


@app.post("/plan", response_model=PlanResponse)
def create_plan(request: PlanRequest) -> dict:
    ml_output = [item.model_dump() for item in request.ml_output]
    resources = request.resources.model_dump()
    try:
        return optimizer.solve(ml_output, resources)
    except Exception:
        return fallback.solve(ml_output, resources)


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", "3000")))

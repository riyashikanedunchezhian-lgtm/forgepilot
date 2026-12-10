from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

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

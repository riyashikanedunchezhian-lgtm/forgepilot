from typing import Literal, Optional
from pydantic import BaseModel, Field, model_validator


class MLOutputItem(BaseModel):
    machine_id: str
    risk_score: float = Field(ge=0.0, le=1.0)
    rul_hours: float = Field(ge=0.0)
    confidence: float = Field(ge=0.0, le=1.0)


class MachineResource(BaseModel):
    criticality: int = Field(ge=1, le=10)
    repair_min: int = Field(ge=0)
    inspect_min: int = Field(ge=0)
    part: str


class Technician(BaseModel):
    name: str
    free_windows: list[str]


class Window(BaseModel):
    id: str
    label: str
    capacity_min: int = Field(ge=0)
    delay_h: float = Field(ge=0.0)
    downtime_rate: int = Field(ge=0)


class Resources(BaseModel):
    machines: dict[str, MachineResource]
    parts: dict[str, int]
    technicians: list[Technician]
    windows: list[Window]


class PlanRequest(BaseModel):
    ml_output: list[MLOutputItem]
    resources: Resources

    @model_validator(mode="after")
    def validate_machines_present(self) -> "PlanRequest":
        missing = [
            item.machine_id
            for item in self.ml_output
            if item.machine_id not in self.resources.machines
        ]
        if missing:
            raise ValueError(
                f"Machine(s) missing from resources.machines: {', '.join(missing)}"
            )
        return self


class PlanItem(BaseModel):
    machine_id: str
    action: Literal["repair", "inspect", "defer", "escalate"]
    window: Optional[str] = None
    part: Optional[str] = None
    technician: Optional[str] = None
    reason: str
    needs_manual_inspection: bool


class InfeasibleItem(BaseModel):
    machine_id: str
    attempted: str = "repair"
    reason: str


class ScenarioMetrics(BaseModel):
    downtime_min: int
    unplanned_high_risk: int
    infeasible_recommendations: int
    residual_risk: float


class PlanMetrics(BaseModel):
    plan: ScenarioMetrics
    baseline: ScenarioMetrics


class PlanResponse(BaseModel):
    status: Literal["OPTIMAL", "FALLBACK"]
    baseline: list[str]
    plan: list[PlanItem]
    infeasible: list[InfeasibleItem]
    metrics: PlanMetrics

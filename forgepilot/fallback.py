DEFER_MAX_RISK = 0.50
INSPECT_MAX_RISK = 0.80
LOW_CONF = 0.60


def compute_baseline(ml_output: list[dict]) -> list[str]:
    """Return machine_ids sorted by risk_score descending."""
    ordered = sorted(ml_output, key=lambda item: item["risk_score"], reverse=True)
    return [item["machine_id"] for item in ordered]


def get_usable_windows(resources: dict) -> list[dict]:
    """Return windows where at least one technician is free."""
    free_ids = {
        win_id
        for tech in resources.get("technicians", [])
        for win_id in tech.get("free_windows", [])
    }
    return [w for w in resources.get("windows", []) if w["id"] in free_ids]


def inspect_allowed(risk_score: float, confidence: float) -> bool:
    return risk_score < INSPECT_MAX_RISK or confidence < LOW_CONF


def assign_technician(window_id: str | None, resources: dict) -> str | None:
    """Return the first technician free in window_id, or None if no window."""
    if not window_id:
        return None
    for tech in resources.get("technicians", []):
        if window_id in tech.get("free_windows", []):
            return tech["name"]
    return None


def build_infeasible(ml_output: list[dict], resources: dict, plan: list[dict]) -> list[dict]:
    """Build infeasible entries only for non-repaired machines blocked by a hard constraint."""
    machines_res = resources.get("machines", {})
    parts_stock = resources.get("parts", {})
    usable_windows = get_usable_windows(resources)
    plan_by_id = {entry["machine_id"]: entry for entry in plan}

    window_used: dict[str, int] = {w["id"]: 0 for w in usable_windows}
    part_allocations: dict[str, list[str]] = {}

    for entry in plan:
        m_id = entry["machine_id"]
        action = entry["action"]
        win_id = entry.get("window")
        m_res = machines_res[m_id]
        if action == "repair" and win_id in window_used:
            window_used[win_id] += int(m_res["repair_min"])
            part_name = entry.get("part") or m_res["part"]
            part_allocations.setdefault(part_name, []).append(m_id)
        elif action == "inspect" and win_id in window_used:
            window_used[win_id] += int(m_res["inspect_min"])

    infeasible: list[dict] = []
    for item in ml_output:
        m_id = item["machine_id"]
        entry = plan_by_id[m_id]
        if entry["action"] == "repair":
            continue

        m_res = machines_res[m_id]
        part = m_res["part"]
        stock = int(parts_stock.get(part, 0))
        repair_min = int(m_res["repair_min"])
        rul = item["rul_hours"]

        if stock <= 0:
            infeasible.append({
                "machine_id": m_id,
                "attempted": "repair",
                "reason": f"no spare {part} in stock",
            })
            continue

        allocated_others = [mid for mid in part_allocations.get(part, []) if mid != m_id]
        if len(allocated_others) >= stock:
            machines_str = ", ".join(allocated_others)
            infeasible.append({
                "machine_id": m_id,
                "attempted": "repair",
                "reason": f"only {stock} {part} in stock, allocated to Machine {machines_str}",
            })
            continue

        own_win = entry.get("window")
        own_dur = int(m_res["inspect_min"]) if entry["action"] == "inspect" else 0
        has_feasible_window = any(
            w["delay_h"] <= rul
            and (window_used[w["id"]] - (own_dur if w["id"] == own_win else 0) + repair_min)
            <= int(w["capacity_min"])
            for w in usable_windows
        )
        if not has_feasible_window:
            infeasible.append({
                "machine_id": m_id,
                "attempted": "repair",
                "reason": "no feasible technician/window before predicted failure",
            })

    return infeasible


def build_reason(
    item: dict,
    m_res: dict,
    entry: dict,
    infeasible_by_id: dict[str, str],
) -> str:
    """Build a short deterministic explanation for the chosen action."""
    if item["confidence"] < LOW_CONF:
        return "Low model confidence, manual inspection recommended."

    m_id = item["machine_id"]
    risk = item["risk_score"]
    rul = item["rul_hours"]
    rul_str = f"{int(rul)}h" if float(rul).is_integer() else f"{rul:g}h"
    action = entry["action"]
    win_id = entry.get("window")
    part = m_res["part"]
    inf_reason = infeasible_by_id.get(m_id)

    if action == "repair":
        severity = "critical" if risk >= INSPECT_MAX_RISK else "elevated"
        return f"Repair: risk {risk:.2f} {severity}, {part} in stock, fits {win_id} within {rul_str} RUL."

    if action == "inspect":
        if inf_reason:
            if "allocated to Machine " in inf_reason:
                alloc_machines = inf_reason.split("allocated to Machine ", 1)[1]
                return f"Inspect: risk {risk:.2f}, {part} allocated to Machine {alloc_machines}."
            return f"Inspect: risk {risk:.2f}, {inf_reason}."
        return f"Inspect: risk {risk:.2f}, fits {win_id} within {rul_str} RUL."

    if action == "escalate":
        if inf_reason == "no feasible technician/window before predicted failure":
            return "Escalate: no technician window before predicted failure."
        if inf_reason:
            return f"Escalate: {inf_reason}."
        return f"Escalate: risk {risk:.2f}, manual review required."

    return f"Defer: risk {risk:.2f} below threshold with {item['confidence']:.2f} confidence."


def compute_metrics(ml_output: list[dict], resources: dict, plan: list[dict]) -> dict:
    """Compute downtime_min, unplanned_high_risk, infeasible_recommendations, and residual_risk."""
    machines_res = resources.get("machines", {})
    ml_by_id = {item["machine_id"]: item for item in ml_output}

    plan_downtime = 0
    plan_unplanned_high_risk = 0
    plan_residual_risk = 0.0
    for entry in plan:
        m_id = entry["machine_id"]
        m_res = machines_res[m_id]
        risk = ml_by_id[m_id]["risk_score"]
        action = entry["action"]
        if action == "repair":
            plan_downtime += int(m_res["repair_min"])
        elif action == "inspect":
            plan_downtime += int(m_res["inspect_min"])
            plan_residual_risk += 0.5 * risk
        else:
            plan_residual_risk += risk
            if risk >= DEFER_MAX_RISK:
                plan_unplanned_high_risk += 1

    rem_parts = {k: int(v) for k, v in resources.get("parts", {}).items()}
    usable_wins = sorted(get_usable_windows(resources), key=lambda w: w["delay_h"])
    rem_cap = {w["id"]: int(w["capacity_min"]) for w in usable_wins}
    ordered = sorted(ml_output, key=lambda item: item["risk_score"], reverse=True)

    base_downtime = 0
    base_unplanned_high_risk = 0
    base_infeasible = 0
    base_residual_risk = 0.0
    for item in ordered:
        m_id = item["machine_id"]
        m_res = machines_res[m_id]
        repair_min = int(m_res["repair_min"])
        part = m_res["part"]
        risk = item["risk_score"]

        feasible = False
        if rem_parts.get(part, 0) > 0:
            for w in usable_wins:
                w_id = w["id"]
                if w["delay_h"] <= item["rul_hours"] and rem_cap[w_id] >= repair_min:
                    rem_parts[part] -= 1
                    rem_cap[w_id] -= repair_min
                    base_downtime += repair_min
                    feasible = True
                    break

        if not feasible:
            base_unplanned_high_risk += 1
            base_infeasible += 1
            base_residual_risk += risk

    return {
        "plan": {
            "downtime_min": plan_downtime,
            "unplanned_high_risk": plan_unplanned_high_risk,
            "infeasible_recommendations": 0,
            "residual_risk": round(plan_residual_risk, 4),
        },
        "baseline": {
            "downtime_min": base_downtime,
            "unplanned_high_risk": base_unplanned_high_risk,
            "infeasible_recommendations": base_infeasible,
            "residual_risk": round(base_residual_risk, 4),
        },
    }


def finalize_response(
    status: str,
    ml_output: list[dict],
    resources: dict,
    raw_plan: list[dict],
) -> dict:
    """Attach technician, reason, infeasible list, and metrics to a solved plan."""
    machines_res = resources.get("machines", {})
    ml_by_id = {item["machine_id"]: item for item in ml_output}
    infeasible = build_infeasible(ml_output, resources, raw_plan)
    infeasible_by_id = {entry["machine_id"]: entry["reason"] for entry in infeasible}

    enriched_plan = []
    for entry in raw_plan:
        m_id = entry["machine_id"]
        item = ml_by_id[m_id]
        m_res = machines_res[m_id]
        win_id = entry.get("window")
        enriched_plan.append({
            "machine_id": m_id,
            "action": entry["action"],
            "window": win_id,
            "part": entry.get("part"),
            "technician": assign_technician(win_id, resources),
            "reason": build_reason(item, m_res, entry, infeasible_by_id),
            "needs_manual_inspection": item["confidence"] < LOW_CONF,
        })

    return {
        "status": status,
        "baseline": compute_baseline(ml_output),
        "plan": enriched_plan,
        "infeasible": infeasible,
        "metrics": compute_metrics(ml_output, resources, enriched_plan),
    }


def solve(ml_output: list[dict], resources: dict) -> dict:
    """Greedy fallback maintenance planner sorted by risk * criticality descending."""
    machines_res = resources.get("machines", {})
    remaining_parts = {k: int(v) for k, v in resources.get("parts", {}).items()}
    usable_windows = sorted(get_usable_windows(resources), key=lambda w: w["delay_h"])
    remaining_cap = {w["id"]: int(w["capacity_min"]) for w in usable_windows}

    prioritized = sorted(
        ml_output,
        key=lambda item: item["risk_score"] * machines_res[item["machine_id"]]["criticality"],
        reverse=True,
    )

    plan_by_id: dict[str, dict] = {}
    for item in prioritized:
        m_id = item["machine_id"]
        risk = item["risk_score"]
        rul = item["rul_hours"]
        conf = item["confidence"]
        m_res = machines_res[m_id]
        repair_min = int(m_res["repair_min"])
        inspect_min = int(m_res["inspect_min"])
        part = m_res["part"]

        assigned = False
        if remaining_parts.get(part, 0) > 0:
            for w in usable_windows:
                w_id = w["id"]
                if w["delay_h"] <= rul and remaining_cap[w_id] >= repair_min:
                    plan_by_id[m_id] = {
                        "machine_id": m_id,
                        "action": "repair",
                        "window": w_id,
                        "part": part,
                    }
                    remaining_parts[part] -= 1
                    remaining_cap[w_id] -= repair_min
                    assigned = True
                    break

        if not assigned and inspect_allowed(risk, conf):
            for w in usable_windows:
                w_id = w["id"]
                if w["delay_h"] <= rul and remaining_cap[w_id] >= inspect_min:
                    plan_by_id[m_id] = {
                        "machine_id": m_id,
                        "action": "inspect",
                        "window": w_id,
                        "part": None,
                    }
                    remaining_cap[w_id] -= inspect_min
                    assigned = True
                    break

        if not assigned:
            plan_by_id[m_id] = {
                "machine_id": m_id,
                "action": "escalate",
                "window": None,
                "part": None,
            }

    raw_plan = [plan_by_id[item["machine_id"]] for item in ml_output]
    return finalize_response("FALLBACK", ml_output, resources, raw_plan)

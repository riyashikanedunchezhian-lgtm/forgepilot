from ortools.sat.python import cp_model

try:
    from . import fallback
    from .fallback import (
        DEFER_MAX_RISK,
        LOW_CONF,
        finalize_response,
        get_usable_windows,
        inspect_allowed,
    )
except ImportError:
    import fallback
    from fallback import (
        DEFER_MAX_RISK,
        LOW_CONF,
        finalize_response,
        get_usable_windows,
        inspect_allowed,
    )

K = 1000


def solve(ml_output: list[dict], resources: dict) -> dict:
    """Solve maintenance scheduling with OR-Tools CP-SAT; fall back on error."""
    try:
        model = cp_model.CpModel()
        machines_res = resources.get("machines", {})
        parts_stock = resources.get("parts", {})
        usable_windows = get_usable_windows(resources)

        all_options = []
        machine_options: dict[str, list] = {}

        for item in ml_output:
            m_id = item["machine_id"]
            risk = item["risk_score"]
            rul = item["rul_hours"]
            conf = item["confidence"]
            m_res = machines_res[m_id]
            crit = int(m_res["criticality"])
            repair_min = int(m_res["repair_min"])
            inspect_min = int(m_res["inspect_min"])
            part = m_res["part"]
            stock = int(parts_stock.get(part, 0))

            opts = []
            for w in usable_windows:
                w_id = w["id"]
                delay_h = w["delay_h"]
                downtime_rate = int(w["downtime_rate"])

                if stock > 0 and delay_h <= rul:
                    var = model.NewBoolVar(f"x_{m_id}_repair_{w_id}")
                    cost = int(repair_min * downtime_rate) + int(delay_h * risk * crit * K / 10)
                    opts.append((var, "repair", w_id, part, repair_min, cost))

                if inspect_allowed(risk, conf) and delay_h <= rul:
                    var = model.NewBoolVar(f"x_{m_id}_inspect_{w_id}")
                    cost = (
                        int(inspect_min * downtime_rate)
                        + int(delay_h * risk * 0.5 * crit * K / 10)
                        + int(risk * 0.5 * crit * K)
                    )
                    opts.append((var, "inspect", w_id, None, inspect_min, cost))

            defer_allowed = risk < DEFER_MAX_RISK and conf >= LOW_CONF
            base_defer_cost = int(risk * crit * K)
            defer_cost = base_defer_cost if defer_allowed else 20 * base_defer_cost
            defer_var = model.NewBoolVar(f"x_{m_id}_defer_none")
            reported_action = "defer" if defer_allowed else "escalate"
            opts.append((defer_var, reported_action, None, None, 0, defer_cost))

            model.AddExactlyOne([opt[0] for opt in opts])
            machine_options[m_id] = opts
            all_options.extend(opts)

        # Constraint 2: Per window, sum of durations <= capacity_min.
        for w in usable_windows:
            w_id = w["id"]
            cap = int(w["capacity_min"])
            terms = [opt[0] * opt[4] for opt in all_options if opt[2] == w_id and opt[4] > 0]
            if terms:
                model.Add(sum(terms) <= cap)

        # Constraint 3: Per part, total parts consumed <= stock.
        for part_name, stock in parts_stock.items():
            terms = [opt[0] for opt in all_options if opt[3] == part_name]
            if terms:
                model.Add(sum(terms) <= int(stock))

        model.Minimize(sum(opt[0] * opt[5] for opt in all_options))

        solver = cp_model.CpSolver()
        status = solver.Solve(model)
        if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            return fallback.solve(ml_output, resources)

        raw_plan = []
        for item in ml_output:
            m_id = item["machine_id"]
            chosen = next(opt for opt in machine_options[m_id] if solver.Value(opt[0]) == 1)
            raw_plan.append({
                "machine_id": m_id,
                "action": chosen[1],
                "window": chosen[2],
                "part": chosen[3],
            })

        return finalize_response("OPTIMAL", ml_output, resources, raw_plan)
    except Exception:
        return fallback.solve(ml_output, resources)

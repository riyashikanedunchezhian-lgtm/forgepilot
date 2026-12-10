"""Reporter: optimizer plan + citations -> plain-language work order."""
from . import llm, rag

SYSTEM = """You write short maintenance work orders for a factory floor supervisor.
Use ONLY the facts given. Cite evidence inline as [ID]. Plain language, no jargon.
Format: one paragraph per machine starting with 'Machine X - ACTION', then one final line 'Summary:'.
If a machine is escalated, say clearly that a human must decide and why. Max 140 words total."""


def attach_evidence(plan_items: list[dict]) -> list[dict]:
    out = []
    for p in plan_items:
        out.append({**p, "citations": rag.retrieve(p["machine_id"], p["action"], p.get("part"))})
    return out


def _template(items: list[dict], windows: dict[str, str], metrics: dict) -> str:
    lines = []
    for p in items:
        cite = f" [{p['citations'][0]['id']}]" if p["citations"] else ""
        when = windows.get(p.get("window") or "", "")
        if p["action"] == "repair":
            lines.append(f"Machine {p['machine_id']} - REPAIR {when}: replace the {p['part']} ({p['technician']}). {p['reason']}{cite}")
        elif p["action"] == "inspect":
            flag = " Model confidence is low - manual inspection required." if p["needs_manual_inspection"] else ""
            lines.append(f"Machine {p['machine_id']} - INSPECT {when} ({p['technician']}). {p['reason']}{flag}{cite}")
        elif p["action"] == "escalate":
            lines.append(f"Machine {p['machine_id']} - ESCALATE: needs a supervisor decision. {p['reason']}{cite}")
        else:
            lines.append(f"Machine {p['machine_id']} - DEFER: no action now. {p['reason']}{cite}")
    plan, base = metrics["plan"], metrics["baseline"]
    lines.append(
        f"Summary: planned downtime {plan['downtime_min']} min vs {base['downtime_min']} min for a risk-only list; "
        f"{base['infeasible_recommendations']} of the baseline's alerts could not actually be done."
    )
    return "\n\n".join(lines)


def write_work_order(plan_response: dict, windows: list[dict]) -> dict:
    items = attach_evidence(plan_response["plan"])
    wmap = {w["id"]: w["label"] for w in windows}
    facts = "\n".join(
        f"- Machine {p['machine_id']}: action={p['action']}, window={wmap.get(p.get('window') or '', 'n/a')}, "
        f"part={p.get('part')}, technician={p.get('technician')}, reason={p['reason']}, "
        f"low_confidence={p['needs_manual_inspection']}, evidence=" +
        " | ".join(f"[{c['id']}] {c['quote']}" for c in p["citations"])
        for p in items
    )
    infeasible = "\n".join(f"- {i['machine_id']}: {i['reason']}" for i in plan_response["infeasible"]) or "none"
    m = plan_response["metrics"]
    facts += f"\nInfeasible: {infeasible}\nMetrics plan={m['plan']} baseline={m['baseline']}"
    text = llm.ask(SYSTEM, facts, max_tokens=500)
    source = "llm"
    if not text:
        text, source = _template(items, wmap, m), "template"
    return {"work_order": text.strip(), "source": source, "evidence": items}

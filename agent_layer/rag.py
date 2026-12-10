"""RAG-lite: keyword retrieval over a tiny local corpus (no vector DB needed).
Hard-coded corpus in data/manuals.json = guaranteed citations on stage.
"""
import json
import re
from pathlib import Path

CORPUS = json.loads((Path(__file__).parent / "data" / "manuals.json").read_text())


def _tokens(s: str) -> set[str]:
    return set(re.findall(r"[a-z]+", s.lower()))


def retrieve(machine_id: str, action: str, part: str | None = None, k: int = 2) -> list[dict]:
    query = _tokens(f"{action} {part or ''}") | ({"escalate", "supervisor", "manual"} if action == "escalate" else set())
    scored = []
    for d in CORPUS:
        if machine_id not in d["machines"]:
            continue
        score = len(query & (set(d["keywords"]) | _tokens(d["text"]))) + 0.5  # +0.5: machine match
        if f"-{machine_id}-" in d["id"]:
            score += 1  # machine-specific log beats generic manual
        scored.append((score, d))
    scored.sort(key=lambda x: -x[0])
    return [{"id": d["id"], "source": d["source"], "quote": d["text"]} for _, d in scored[:k]]

"""Parser: free text ("2 spare bearings, Ramesh free Sunday") -> structured resources.

Output shape matches schemas.Resources pieces the optimizer consumes:
  {"parts": {"bearing": 2}, "technicians": [{"name": "Ramesh", "free_windows": ["W3"]}]}
LLM first (few-shot), regex fallback if no API key / bad JSON.
"""
import json
import re
from copy import deepcopy

from . import llm

SYSTEM = """You convert a factory maintenance supervisor's note into JSON.
Return ONLY a JSON object, no prose, with exactly these keys:
  "parts": {part_name_singular_lowercase: integer stock count}
  "technicians": [{"name": str, "free_windows": [window ids]}]
Rules:
- Only include parts / technicians explicitly mentioned.
- Map times to the window ids given in WINDOWS by matching their labels
  (today/tonight -> the "Today" window, tomorrow -> "Tomorrow", Sunday/weekend -> "Sunday").
- "all week" / "available" with no time = every window id.
- "no spare X" / "out of X" = X: 0.
- A technician who is "off", "unavailable" or "on leave" gets free_windows: [].

EXAMPLES (WINDOWS: W1=Today 18:00, W2=Tomorrow 06:00, W3=Sunday)
Input: 2 spare bearings, Ramesh free Sunday
Output: {"parts": {"bearing": 2}, "technicians": [{"name": "Ramesh", "free_windows": ["W3"]}]}
Input: no motors left. Ramesh is on leave, Priya can do tomorrow morning or Sunday
Output: {"parts": {"motor": 0}, "technicians": [{"name": "Ramesh", "free_windows": []}, {"name": "Priya", "free_windows": ["W2", "W3"]}]}
Input: 1 motor and 3 bearings in stock, Ramesh available all week
Output: {"parts": {"motor": 1, "bearing": 3}, "technicians": [{"name": "Ramesh", "free_windows": ["W1", "W2", "W3"]}]}
"""

NUM_WORDS = {"no": 0, "zero": 0, "one": 1, "a": 1, "an": 1, "two": 2, "three": 3, "four": 4, "five": 5}
KNOWN_PARTS = ["motor", "bearing", "belt", "seal", "pump", "gearbox", "sensor"]


def _window_ids(windows):
    return [w["id"] for w in windows]


def _windows_from_text(text: str, windows: list[dict]) -> list[str]:
    t = text.lower()
    ids = _window_ids(windows)
    if re.search(r"\b(on leave|off|unavailable|not available|absent|sick)\b", t):
        return []
    if re.search(r"\b(all week|any ?time|available|every day|all windows)\b", t) and not re.search(
        r"\b(today|tonight|tomorrow|sunday|weekend|morning)\b", t
    ):
        return ids
    found = []
    for w in windows:
        label = w["label"].lower()
        key_words = [k for k in re.findall(r"[a-z]+", label) if k not in ("at",)]
        hit = any(k in t for k in key_words)
        if w["label"].lower().startswith("today") and re.search(r"\b(tonight|evening)\b", t):
            hit = True
        if "tomorrow" in label and re.search(r"\bmorning\b", t) and "tomorrow" not in t:
            hit = hit or True
        if "sunday" in label and "weekend" in t:
            hit = True
        if hit:
            found.append(w["id"])
    return found


def rule_parse(text: str, windows: list[dict]) -> dict:
    parts: dict[str, int] = {}
    for m in re.finditer(r"\b(no|zero|one|two|three|four|five|a|an|\d+)\s+(?:spare\s+)?([a-z]+?)s?\b", text.lower()):
        qty_raw, name = m.group(1), m.group(2)
        if name in KNOWN_PARTS:
            parts[name] = int(qty_raw) if qty_raw.isdigit() else NUM_WORDS[qty_raw]
    for m in re.finditer(r"\bout of ([a-z]+?)s?\b", text.lower()):
        if m.group(1) in KNOWN_PARTS:
            parts[m.group(1)] = 0

    technicians = []
    for clause in re.split(r"[.;\n]|,(?=\s*[A-Z])", text):
        nm = re.search(r"\b([A-Z][a-z]{2,})\b(?=\s+(?:is|can|will|free|available|off|on|works?))", clause)
        if nm and nm.group(1).lower() not in ("no", "tomorrow", "today", "sunday"):
            technicians.append({"name": nm.group(1), "free_windows": _windows_from_text(clause, windows)})
    return {"parts": parts, "technicians": technicians}


def _extract_json(raw: str) -> dict | None:
    if not raw:
        return None
    m = re.search(r"\{.*\}", raw, re.S)
    if not m:
        return None
    try:
        data = json.loads(m.group(0))
    except json.JSONDecodeError:
        return None
    if not isinstance(data.get("parts", {}), dict) or not isinstance(data.get("technicians", []), list):
        return None
    return data


def _clean(data: dict, windows: list[dict]) -> dict:
    valid = set(_window_ids(windows))
    parts = {str(k).lower().rstrip("s") if str(k).lower().endswith("s") else str(k).lower(): max(0, int(v))
             for k, v in data.get("parts", {}).items()}
    techs = []
    for t in data.get("technicians", []):
        if not isinstance(t, dict) or not t.get("name"):
            continue
        techs.append({"name": str(t["name"]), "free_windows": [w for w in t.get("free_windows", []) if w in valid]})
    return {"parts": parts, "technicians": techs}


def parse_text(text: str, windows: list[dict]) -> dict:
    """Returns {"parsed": {...}, "source": "llm"|"rules"}."""
    legend = ", ".join(f"{w['id']}={w['label']}" for w in windows)
    raw = llm.ask(SYSTEM, f"WINDOWS: {legend}\nInput: {text}\nOutput:", max_tokens=400)
    data = _extract_json(raw) if raw else None
    if data is not None:
        try:
            return {"parsed": _clean(data, windows), "source": "llm"}
        except (ValueError, TypeError):
            pass
    return {"parsed": _clean(rule_parse(text, windows), windows), "source": "rules"}


def apply_to_resources(resources: dict, parsed: dict) -> dict:
    """Merge parsed overrides onto a base resources dict (returns a copy)."""
    out = deepcopy(resources)
    out["parts"].update(parsed.get("parts", {}))
    if parsed.get("technicians"):
        out["technicians"] = parsed["technicians"]
    return out

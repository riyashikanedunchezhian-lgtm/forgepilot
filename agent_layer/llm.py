"""Tiny LLM wrapper. Returns None on ANY failure so callers fall back offline."""
import os

MODEL = os.getenv("FORGEPILOT_MODEL", "claude-sonnet-4-5")


def available() -> bool:
    return bool(os.getenv("ANTHROPIC_API_KEY")) and os.getenv("FORGEPILOT_OFFLINE") != "1"


def ask(system: str, user: str, max_tokens: int = 800) -> str | None:
    if not available():
        return None
    try:
        import anthropic

        client = anthropic.Anthropic(timeout=15.0, max_retries=1)
        msg = client.messages.create(
            model=MODEL,
            max_tokens=max_tokens,
            temperature=0,
            system=system,
            messages=[{"role": "user", "content": user}],
        )
        return "".join(b.text for b in msg.content if getattr(b, "type", "") == "text")
    except Exception as exc:  # network, auth, rate limit, bad model name...
        print(f"[llm] falling back offline: {exc}")
        return None

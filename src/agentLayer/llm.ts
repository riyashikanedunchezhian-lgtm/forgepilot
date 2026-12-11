import { GoogleGenAI, ThinkingLevel } from "@google/genai";

export const MODEL = process.env.FORGEPILOT_MODEL || "gemini-4-hydrogen";
export const GROQ_MODEL = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";

const ATTEMPT_TIMEOUT_MS = 20_000;
const MAX_ATTEMPTS = 2;
const QUOTA_COOLDOWN_MS = 15 * 60_000;
const MAX_CACHE_ENTRIES = 100;
const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";

let cachedGeminiKey: string | undefined;
let cachedGroqKey: string | undefined;
let cachedGeminiClient: GoogleGenAI | null = null;
let geminiBlockedUntil = 0;
let groqBlockedUntil = 0;
let lastNotice: string | null = null;
const responseCache = new Map<string, string>();

function syncKeys(): { geminiKey: string | undefined; groqKey: string | undefined } {
  const geminiKey = process.env.GEMINI_API_KEY;
  const groqKey = process.env.GROQ_API_KEY;
  if (geminiKey !== cachedGeminiKey || groqKey !== cachedGroqKey) {
    cachedGeminiKey = geminiKey;
    cachedGroqKey = groqKey;
    cachedGeminiClient = null;
    geminiBlockedUntil = 0;
    groqBlockedUntil = 0;
    lastNotice = null;
    responseCache.clear();
  }
  return { geminiKey, groqKey };
}

function getGeminiClient(): GoogleGenAI | null {
  const { geminiKey } = syncKeys();
  if (!geminiKey) {
    return null;
  }
  if (!cachedGeminiClient) {
    cachedGeminiClient = new GoogleGenAI({
      apiKey: geminiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return cachedGeminiClient;
}

function preferGroq(): boolean {
  return (process.env.LLM_PROVIDER || "").toLowerCase() === "groq";
}

function isGeminiReady(): boolean {
  const { geminiKey } = syncKeys();
  return (
    Boolean(geminiKey) &&
    process.env.FORGEPILOT_OFFLINE !== "1" &&
    Date.now() >= geminiBlockedUntil
  );
}

function isGroqReady(): boolean {
  const { groqKey } = syncKeys();
  return (
    Boolean(groqKey) &&
    process.env.FORGEPILOT_OFFLINE !== "1" &&
    Date.now() >= groqBlockedUntil
  );
}

export function available(): boolean {
  const { geminiKey, groqKey } = syncKeys();
  if (process.env.FORGEPILOT_OFFLINE === "1") {
    return false;
  }
  return Boolean(geminiKey || groqKey);
}

export function getStatus(): {
  available: boolean;
  provider: "gemini" | "groq" | "offline";
  model: string;
  quotaExhausted: boolean;
  notice: string | null;
} {
  const { geminiKey, groqKey } = syncKeys();
  const offlineForced = process.env.FORGEPILOT_OFFLINE === "1";

  if (!offlineForced) {
    if (preferGroq() && isGroqReady()) {
      return {
        available: true,
        provider: "groq",
        model: GROQ_MODEL,
        quotaExhausted: false,
        notice: null,
      };
    }
    if (isGeminiReady()) {
      return {
        available: true,
        provider: "gemini",
        model: MODEL,
        quotaExhausted: false,
        notice: null,
      };
    }
    if (isGroqReady()) {
      return {
        available: true,
        provider: "groq",
        model: GROQ_MODEL,
        quotaExhausted: false,
        notice: null,
      };
    }
  }

  const geminiExhausted = Boolean(geminiKey) && Date.now() < geminiBlockedUntil;
  const groqExhausted = Boolean(groqKey) && Date.now() < groqBlockedUntil;
  const quotaExhausted = !offlineForced && (geminiExhausted || groqExhausted);

  return {
    available: false,
    provider: "offline",
    model: groqKey && !geminiKey ? GROQ_MODEL : MODEL,
    quotaExhausted,
    notice: quotaExhausted ? lastNotice : null,
  };
}

function isQuotaExhaustedError(exc: unknown): boolean {
  if (!exc || typeof exc !== "object") {
    return false;
  }
  const err = exc as { status?: number; message?: string };
  if (err.status === 429) {
    return true;
  }
  const msg = (err.message ?? "").toUpperCase();
  return msg.includes("RESOURCE_EXHAUSTED") || msg.includes("QUOTA");
}

function isTransientError(exc: unknown): boolean {
  if (!exc || typeof exc !== "object") {
    return false;
  }
  if (isQuotaExhaustedError(exc)) {
    return false;
  }
  const err = exc as { status?: number; message?: string };
  if (err.status && [500, 502, 503, 504].includes(err.status)) {
    return true;
  }
  const msg = (err.message ?? "").toLowerCase();
  return msg.includes("timed out") || msg.includes("unavailable") || msg.includes("network");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function setCached(key: string, value: string): void {
  if (responseCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey !== undefined) {
      responseCache.delete(oldestKey);
    }
  }
  responseCache.set(key, value);
}

async function askGemini(system: string, user: string): Promise<string | null> {
  if (!isGeminiReady()) {
    return null;
  }

  const cacheKey = `gemini\0${MODEL}\0${system}\0${user}`;
  const cached = responseCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const ai = getGeminiClient();
  if (!ai) {
    return null;
  }

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(
          () => reject(new Error("Gemini request timed out")),
          ATTEMPT_TIMEOUT_MS,
        );
      });

      const response = await Promise.race([
        ai.models.generateContent({
          model: MODEL,
          contents: user,
          config: {
            systemInstruction: system,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        }),
        timeoutPromise,
      ]);

      const text = response.text?.trim();
      if (text) {
        lastNotice = null;
        setCached(cacheKey, text);
        return text;
      }
      return null;
    } catch (exc) {
      if (isQuotaExhaustedError(exc)) {
        geminiBlockedUntil = Date.now() + QUOTA_COOLDOWN_MS;
        lastNotice =
          "Gemini free-tier quota exceeded (429 RESOURCE_EXHAUSTED). Running fallback; select a billing-enabled Gemini key or add GROQ_API_KEY in Settings > Secrets.";
        console.log("[llm] Gemini quota exceeded (429); falling back.");
        return null;
      }

      if (attempt < MAX_ATTEMPTS && isTransientError(exc)) {
        const delayMs = 600 * 2 ** (attempt - 1);
        await sleep(delayMs);
        continue;
      }

      const message = exc instanceof Error ? exc.message : String(exc);
      console.log(`[llm] Gemini falling back: ${message}`);
      return null;
    } finally {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }
    }
  }

  return null;
}

async function askGroq(system: string, user: string, maxTokens: number): Promise<string | null> {
  if (!isGroqReady()) {
    return null;
  }
  const { groqKey } = syncKeys();
  if (!groqKey) {
    return null;
  }

  const cacheKey = `groq\0${GROQ_MODEL}\0${system}\0${user}`;
  const cached = responseCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(GROQ_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${groqKey}`,
        },
        body: JSON.stringify({
          model: GROQ_MODEL,
          temperature: 0,
          max_tokens: maxTokens,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        }),
        signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
      });

      if (res.status === 429) {
        groqBlockedUntil = Date.now() + QUOTA_COOLDOWN_MS;
        lastNotice = "Groq rate/quota limit reached (429). Running offline fallback.";
        console.log("[llm] Groq quota/rate limit (429); falling back offline.");
        return null;
      }

      if (!res.ok) {
        const bodyText = await res.text();
        const err = Object.assign(new Error(`Groq HTTP ${res.status}: ${bodyText}`), {
          status: res.status,
        });
        throw err;
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
      };
      const text = data.choices?.[0]?.message?.content?.trim();
      if (text) {
        lastNotice = null;
        setCached(cacheKey, text);
        return text;
      }
      return null;
    } catch (exc) {
      if (attempt < MAX_ATTEMPTS && isTransientError(exc)) {
        const delayMs = 600 * 2 ** (attempt - 1);
        await sleep(delayMs);
        continue;
      }
      const message = exc instanceof Error ? exc.message : String(exc);
      console.log(`[llm] Groq falling back offline: ${message}`);
      return null;
    }
  }

  return null;
}

export async function ask(
  system: string,
  user: string,
  maxTokens = 800,
): Promise<string | null> {
  if (!available()) {
    return null;
  }

  if (preferGroq()) {
    const groqOut = await askGroq(system, user, maxTokens);
    if (groqOut !== null) {
      return groqOut;
    }
    return askGemini(system, user);
  }

  const geminiOut = await askGemini(system, user);
  if (geminiOut !== null) {
    return geminiOut;
  }
  return askGroq(system, user, maxTokens);
}

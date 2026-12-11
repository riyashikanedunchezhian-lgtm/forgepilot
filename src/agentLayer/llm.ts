import { GoogleGenAI, ThinkingLevel } from "@google/genai";

export const MODEL = process.env.FORGEPILOT_MODEL || "gemini-4-hydrogen";

const ATTEMPT_TIMEOUT_MS = 20_000;
const MAX_ATTEMPTS = 3;

let cachedApiKey: string | undefined;
let cachedClient: GoogleGenAI | null = null;

function getClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return null;
  }
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return cachedClient;
}

export function available(): boolean {
  return Boolean(process.env.GEMINI_API_KEY) && process.env.FORGEPILOT_OFFLINE !== "1";
}

function isTransientError(exc: unknown): boolean {
  if (!exc || typeof exc !== "object") {
    return false;
  }
  const err = exc as { status?: number; message?: string };
  if (err.status && [429, 500, 502, 503, 504].includes(err.status)) {
    return true;
  }
  const msg = (err.message ?? "").toLowerCase();
  return msg.includes("timed out") || msg.includes("unavailable") || msg.includes("network");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function ask(
  system: string,
  user: string,
  _maxTokens = 800,
): Promise<string | null> {
  if (!available()) {
    return null;
  }
  const ai = getClient();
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
      return text || null;
    } catch (exc) {
      if (attempt < MAX_ATTEMPTS && isTransientError(exc)) {
        const delayMs = 600 * 2 ** (attempt - 1);
        console.warn(`[llm] transient error on attempt ${attempt}, retrying in ${delayMs}ms:`, exc);
        await sleep(delayMs);
        continue;
      }
      console.warn("[llm] falling back offline:", exc);
      return null;
    } finally {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }
    }
  }

  return null;
}

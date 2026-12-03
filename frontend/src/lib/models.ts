export type AiProvider = "gemini" | "openai" | "anthropic";

export interface AiModelOption {
  id: "gemini" | "openai" | "claude";
  label: string;
  badge: string;
  provider: AiProvider;
  providerName: string;
}

export const AI_MODELS: readonly AiModelOption[] = [
  {
    id: "gemini",
    label: "Gemini 2.5",
    badge: "Google",
    provider: "gemini",
    providerName: "Gemini",
  },
  {
    id: "openai",
    label: "GPT-4o",
    badge: "OpenAI",
    provider: "openai",
    providerName: "OpenAI",
  },
  {
    id: "claude",
    label: "Claude 3.5",
    badge: "Anthropic",
    provider: "anthropic",
    providerName: "Claude",
  },
] as const;

export function getModelOption(modelId: string): AiModelOption {
  const normalized = (modelId || "").trim().toLowerCase();
  return (
    AI_MODELS.find((m) => m.id === normalized) ??
    AI_MODELS.find((m) => m.provider === normalized) ??
    AI_MODELS[0]
  );
}

export interface ApiKeyErrorPayload {
  code: "MISSING_API_KEY" | "INVALID_API_KEY";
  provider?: AiProvider;
  message: string;
}

export function parseApiKeyError(raw: unknown): ApiKeyErrorPayload | null {
  if (!raw) return null;
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  const target =
    typeof record.detail === "object" && record.detail !== null
      ? (record.detail as Record<string, unknown>)
      : record;

  if (target.code === "MISSING_API_KEY" || target.code === "INVALID_API_KEY") {
    const provider =
      target.provider === "openai" ||
      target.provider === "gemini" ||
      target.provider === "anthropic"
        ? target.provider
        : undefined;
    return {
      code: target.code,
      provider,
      message:
        typeof target.message === "string" && target.message.trim()
          ? target.message
          : "API key error. Please check your key in Settings.",
    };
  }
  return null;
}

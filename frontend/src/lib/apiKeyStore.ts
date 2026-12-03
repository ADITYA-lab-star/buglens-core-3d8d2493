import { apiUrl } from "@/lib/api";
import type { AiProvider } from "@/lib/models";

export interface ApiKeyStatusMap {
  openai: boolean;
  gemini: boolean;
  anthropic: boolean;
}

export interface ApiKeyStatusState {
  uid: string | null;
  status: ApiKeyStatusMap;
  isLoading: boolean;
  isLoaded: boolean;
  error: string | null;
}

const DEFAULT_STATUS: ApiKeyStatusMap = {
  openai: false,
  gemini: false,
  anthropic: false,
};

let storeState: ApiKeyStatusState = {
  uid: null,
  status: { ...DEFAULT_STATUS },
  isLoading: false,
  isLoaded: false,
  error: null,
};

const listeners = new Set<() => void>();
let inFlightFetch: { uid: string; promise: Promise<void> } | null = null;
let requestEpoch = 0;

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function setStoreState(next: ApiKeyStatusState) {
  storeState = next;
  emit();
}

export function subscribeApiKeyStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getApiKeyStatusSnapshot(): ApiKeyStatusState {
  return storeState;
}

export function clearApiKeyStatus(): void {
  requestEpoch += 1;
  inFlightFetch = null;
  setStoreState({
    uid: null,
    status: { ...DEFAULT_STATUS },
    isLoading: false,
    isLoaded: false,
    error: null,
  });
}

export interface SettingsStatusShape {
  openai_configured?: boolean;
  gemini_configured?: boolean;
  anthropic_configured?: boolean;
  openai_api_key?: string;
  gemini_api_key?: string;
  anthropic_api_key?: string;
}

export function syncApiKeyStatusFromSettings(
  data: SettingsStatusShape,
  uid?: string | null,
): void {
  setStoreState({
    uid: uid ?? storeState.uid,
    status: {
      openai: data.openai_configured ?? Boolean(data.openai_api_key),
      gemini: data.gemini_configured ?? Boolean(data.gemini_api_key),
      anthropic: data.anthropic_configured ?? Boolean(data.anthropic_api_key),
    },
    isLoading: false,
    isLoaded: true,
    error: null,
  });
}

export async function refreshApiKeyStatus(
  uid: string,
  getToken: () => Promise<string | null>,
): Promise<void> {
  if (!uid) {
    clearApiKeyStatus();
    return;
  }

  if (inFlightFetch && inFlightFetch.uid === uid) {
    return inFlightFetch.promise;
  }

  const epoch = ++requestEpoch;
  setStoreState({
    uid,
    status: storeState.uid === uid ? storeState.status : { ...DEFAULT_STATUS },
    isLoading: true,
    isLoaded: storeState.uid === uid ? storeState.isLoaded : false,
    error: null,
  });

  const promise = (async () => {
    try {
      const token = await getToken();
      if (epoch !== requestEpoch) return;

      const res = await fetch(apiUrl("/settings"), {
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });

      if (epoch !== requestEpoch) return;

      if (!res.ok) {
        throw new Error(`Failed to fetch key status (${res.status})`);
      }

      const data = (await res.json()) as SettingsStatusShape;
      if (epoch !== requestEpoch) return;

      syncApiKeyStatusFromSettings(data, uid);
    } catch (err) {
      if (epoch !== requestEpoch) return;
      setStoreState({
        uid,
        status: { ...DEFAULT_STATUS },
        isLoading: false,
        isLoaded: false,
        error: err instanceof Error ? err.message : "Failed to load key status",
      });
    } finally {
      if (epoch === requestEpoch) {
        inFlightFetch = null;
      }
    }
  })();

  inFlightFetch = { uid, promise };
  return promise;
}

export function isProviderReady(
  state: ApiKeyStatusState,
  provider: AiProvider,
): boolean {
  if (!state.isLoaded || state.isLoading || state.error) {
    return true;
  }
  return state.status[provider];
}

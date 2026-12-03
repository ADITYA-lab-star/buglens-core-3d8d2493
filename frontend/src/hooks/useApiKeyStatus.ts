import { useCallback, useEffect, useSyncExternalStore } from "react";
import { getIdToken, useAuth } from "@/context/AuthContext";
import {
  clearApiKeyStatus,
  getApiKeyStatusSnapshot,
  isProviderReady,
  refreshApiKeyStatus,
  subscribeApiKeyStatus,
  syncApiKeyStatusFromSettings,
} from "@/lib/apiKeyStore";

export {
  clearApiKeyStatus,
  isProviderReady,
  syncApiKeyStatusFromSettings,
  type ApiKeyStatusMap,
  type ApiKeyStatusState,
  type SettingsStatusShape,
} from "@/lib/apiKeyStore";

export function useApiKeyStatus() {
  const { user, loading: authLoading } = useAuth();
  const state = useSyncExternalStore(
    subscribeApiKeyStatus,
    getApiKeyStatusSnapshot,
    getApiKeyStatusSnapshot,
  );

  useEffect(() => {
    if (authLoading) return;
    if (!user?.uid) {
      const current = getApiKeyStatusSnapshot();
      if (current.uid !== null || current.isLoaded || current.isLoading) {
        clearApiKeyStatus();
      }
      return;
    }
    const current = getApiKeyStatusSnapshot();
    if (
      current.uid !== user.uid ||
      (!current.isLoaded && !current.isLoading && !current.error)
    ) {
      void refreshApiKeyStatus(user.uid, getIdToken);
    }
  }, [authLoading, user?.uid]);

  const refresh = useCallback(async () => {
    if (user?.uid) {
      await refreshApiKeyStatus(user.uid, getIdToken);
    }
  }, [user?.uid]);

  return {
    ...state,
    refresh,
  };
}

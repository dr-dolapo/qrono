import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api } from "./api";
import { readCache, writeCache } from "./cache";
import { useSync } from "./sync";

/**
 * Data that's shown from the phone's saved copy straight away, then refreshed from the CRM when
 * the screen comes into view (and after offline changes are sent). With no signal, the saved
 * copy stays, with the time it was last updated.
 */
export function useCached<T>(key: string | null, path: string | null) {
  const [data, setData] = useState<T | null>(() => (key ? (readCache<T>(key)?.value ?? null) : null));
  const [savedAt, setSavedAt] = useState<number | null>(() => (key ? (readCache<T>(key)?.savedAt ?? null) : null));
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const syncVersion = useSync();
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);

  const reload = useCallback(async () => {
    if (!key || !path) return;
    setRefreshing(true);
    try {
      const fresh = await api<T>(path);
      const saved = writeCache(key, fresh);
      if (!alive.current) return;
      setData(fresh);
      setSavedAt(saved.savedAt);
      setError(null);
    } catch (err) {
      if (!alive.current) return;
      // Offline with a saved copy: keep showing it quietly.
      if (err instanceof ApiError && err.code === "network" && readCache(key)) setError(null);
      else setError(err instanceof ApiError ? err.message : "Couldn't load this.");
    } finally {
      if (alive.current) setRefreshing(false);
    }
  }, [key, path]);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );
  useEffect(() => {
    if (syncVersion > 0) void reload();
  }, [syncVersion, reload]);

  const replace = useCallback(
    (value: T) => {
      if (key) writeCache(key, value);
      setData(value);
      setSavedAt(Date.now());
    },
    [key],
  );

  return { data, savedAt, error, refreshing, reload, replace };
}

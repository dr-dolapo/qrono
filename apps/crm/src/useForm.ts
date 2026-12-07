import { useState, type FormEvent } from "react";
import { ApiError } from "./api";

/** Form state: busy flag, a top-level error and per-field errors from the API. */
export function useForm() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [lastError, setLastError] = useState<ApiError | null>(null);

  function handle(action: () => Promise<void>) {
    return async (e?: FormEvent) => {
      e?.preventDefault();
      if (busy) return;
      setBusy(true);
      setError(null);
      setFields({});
      setLastError(null);
      try {
        await action();
      } catch (err) {
        if (err instanceof ApiError) {
          setLastError(err);
          setFields(err.fields);
          if (Object.keys(err.fields).length === 0) setError(err.message);
        } else {
          setError("Something went wrong. Please try again.");
        }
      } finally {
        setBusy(false);
      }
    };
  }
  return { busy, error, fields, lastError, setError, setFields, handle };
}

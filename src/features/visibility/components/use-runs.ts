import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Claim,
  ProviderCapability,
  RunDetail,
  RunInput,
  RunSummary,
} from "../types";

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const data: unknown = await response.json();
  if (!response.ok) {
    const message =
      typeof data === "object" &&
      data !== null &&
      "error" in data &&
      typeof data.error === "string"
        ? data.error
        : `Request failed (${response.status}). Please try again.`;
    throw new Error(message);
  }
  return data as T;
}

function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Something went wrong. Please try again.";
}

export function useRuns() {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [capabilities, setCapabilities] = useState<ProviderCapability[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [savingClaims, setSavingClaims] = useState<Set<string>>(
    () => new Set(),
  );
  const [revision, setRevision] = useState(0);
  const submittingRef = useRef(false);
  const savingRef = useRef(new Set<string>());
  const refresh = useCallback(() => {
    setActionError(null);
    setRevision((value) => value + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let inFlight = false;
    const load = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const [history, config] = await Promise.all([
          request<{ runs: RunSummary[] }>("/api/runs", {
            signal: controller.signal,
          }),
          request<{ providers: ProviderCapability[] }>("/api/providers", {
            signal: controller.signal,
          }),
        ]);
        if (controller.signal.aborted) return;
        setRuns(history.runs);
        setCapabilities(config.providers);
        const id = selectedId ?? history.runs[0]?.id;
        if (id) {
          if (!selectedId) setSelectedId(id);
          const run = await request<RunDetail>(
            `/api/runs/${encodeURIComponent(id)}`,
            { signal: controller.signal },
          );
          if (!controller.signal.aborted) setDetail(run);
        }
        if (!controller.signal.aborted) setError(null);
      } catch (error) {
        if (!controller.signal.aborted) setError(errorMessage(error));
      } finally {
        inFlight = false;
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void load();
    const timer = setInterval(() => void load(), 3000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [selectedId, revision]);

  const createRun = async (input: RunInput) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setActionError(null);
    try {
      const created = await request<{ id: string }>("/api/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      setSelectedId(created.id);
      refresh();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const updateClaim = async (id: string, override: Claim["override"]) => {
    if (savingRef.current.has(id)) return;
    savingRef.current.add(id);
    setSavingClaims(new Set(savingRef.current));
    try {
      await request<{ ok: boolean }>(`/api/claims/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ override }),
      });
      setDetail((run) =>
        run?.analysis
          ? {
              ...run,
              analysis: {
                ...run.analysis,
                claims: run.analysis.claims.map((claim) =>
                  claim.id === id ? { ...claim, override } : claim,
                ),
              },
            }
          : run,
      );
      refresh();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      savingRef.current.delete(id);
      setSavingClaims(new Set(savingRef.current));
    }
  };

  return {
    runs,
    capabilities,
    selectedId,
    setSelectedId,
    detail,
    loading,
    error: actionError ?? error,
    submitting,
    savingClaims,
    createRun,
    updateClaim,
    refresh,
  };
}

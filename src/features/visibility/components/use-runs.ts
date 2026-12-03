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

function isActive(run: Pick<RunSummary, "status"> | null | undefined) {
  return run?.status === "queued" || run?.status === "running";
}

export function useRuns() {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [capabilities, setCapabilities] = useState<ProviderCapability[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [creationError, setCreationError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [savingClaims, setSavingClaims] = useState<Set<string>>(
    () => new Set(),
  );
  const [historyRevision, setHistoryRevision] = useState(0);
  const [providerRevision, setProviderRevision] = useState(0);
  const [detailRevision, setDetailRevision] = useState(0);
  const submittingRef = useRef(false);
  const savingRef = useRef(new Set<string>());
  const selectedActive =
    isActive(runs.find((run) => run.id === selectedId)) ||
    (detail?.id === selectedId && isActive(detail));
  const hasActiveRuns = runs.some(isActive) || selectedActive;
  const refresh = useCallback(() => {
    setActionError(null);
    setLoading(true);
    setHistoryRevision((value) => value + 1);
    setProviderRevision((value) => value + 1);
    setDetailRevision((value) => value + 1);
  }, []);

  // Provider configuration changes only on explicit refresh, never with progress
  // polling or run selection. Ignore requests superseded by a newer action.
  useEffect(() => {
    const controller = new AbortController();
    void request<{ providers: ProviderCapability[] }>("/api/providers", {
      signal: controller.signal,
    })
      .then((config) => {
        if (controller.signal.aborted) return;
        setCapabilities(config.providers);
        setProviderError(null);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setProviderError(errorMessage(error));
      });
    return () => controller.abort();
  }, [providerRevision]);

  useEffect(() => {
    const controller = new AbortController();
    void request<{ runs: RunSummary[] }>("/api/runs", {
      signal: controller.signal,
    })
      .then((history) => {
        if (controller.signal.aborted) return;
        setRuns(history.runs);
        setSelectedId((id) => id ?? history.runs[0]?.id ?? null);
        setHistoryError(null);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setHistoryError(errorMessage(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [historyRevision]);

  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    void request<RunDetail>(`/api/runs/${encodeURIComponent(selectedId)}`, {
      signal: controller.signal,
    })
      .then((run) => {
        if (controller.signal.aborted) return;
        setDetail(run);
        setDetailError(null);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setDetailError(errorMessage(error));
      });
    return () => controller.abort();
  }, [selectedId, detailRevision]);

  useEffect(() => {
    if (!hasActiveRuns || loading) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const history = await request<{ runs: RunSummary[] }>("/api/runs", {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        // Fetch the final detail too: the history response can be the first time
        // we learn that a selected active run has finished.
        if (
          selectedId &&
          (selectedActive ||
            isActive(history.runs.find((run) => run.id === selectedId)))
        ) {
          try {
            const run = await request<RunDetail>(
              `/api/runs/${encodeURIComponent(selectedId)}`,
              { signal: controller.signal },
            );
            if (controller.signal.aborted) return;
            setDetail(run);
            setDetailError(null);
          } catch (error) {
            if (controller.signal.aborted) return;
            setDetailError(errorMessage(error));
          }
        }
        if (controller.signal.aborted) return;
        setRuns(history.runs);
        setHistoryError(null);
      } catch (error) {
        if (!controller.signal.aborted) setHistoryError(errorMessage(error));
      } finally {
        // Schedule after completion so slow requests never overlap. The effect
        // cleans up this timer as soon as every run reaches a terminal status.
        if (!controller.signal.aborted) timer = setTimeout(poll, 5000);
      }
    };
    timer = setTimeout(poll, 5000);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [
    hasActiveRuns,
    selectedActive,
    selectedId,
    loading,
    historyRevision,
    detailRevision,
  ]);

  const selectRun = (id: string) => {
    setDetailError(null);
    if (id === selectedId) setDetailRevision((value) => value + 1);
    else setSelectedId(id);
  };

  const createRun = async (input: RunInput): Promise<boolean> => {
    if (submittingRef.current) return false;
    submittingRef.current = true;
    setSubmitting(true);
    setCreationError(null);
    try {
      const created = await request<{ id: string }>("/api/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      setDetailError(null);
      setSelectedId(created.id);
      setLoading(true);
      setHistoryRevision((value) => value + 1);
      return true;
    } catch (error) {
      setCreationError(errorMessage(error));
      return false;
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const updateClaim = async (id: string, override: Claim["override"]) => {
    if (savingRef.current.has(id)) return;
    savingRef.current.add(id);
    setSavingClaims(new Set(savingRef.current));
    setActionError(null);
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
      setDetailRevision((value) => value + 1);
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
    setSelectedId: selectRun,
    detail,
    loading,
    autoUpdating: hasActiveRuns,
    error: actionError ?? historyError ?? providerError ?? detailError,
    detailError,
    creationError,
    clearCreationError: () => setCreationError(null),
    submitting,
    savingClaims,
    createRun,
    updateClaim,
    refresh,
  };
}

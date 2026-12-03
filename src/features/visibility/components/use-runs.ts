import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Claim,
  Project,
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

function isActive(run: RunSummary | null | undefined) {
  return (
    run?.status === "queued" ||
    run?.status === "running" ||
    run?.analysisStatus === "queued" ||
    run?.analysisStatus === "running"
  );
}

function detailUrl(id: string, executionId: string | null) {
  return `/api/runs/${encodeURIComponent(id)}${executionId ? `?executionId=${encodeURIComponent(executionId)}` : ""}`;
}

export function useRuns() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    null,
  );
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [projectError, setProjectError] = useState<string | null>(null);
  const [projectCreationError, setProjectCreationError] = useState<
    string | null
  >(null);
  const [projectSubmitting, setProjectSubmitting] = useState(false);
  const [projectRevision, setProjectRevision] = useState(0);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [capabilities, setCapabilities] = useState<ProviderCapability[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [executionId, setExecutionId] = useState<string | null>(null);
  const [queueingAnalysis, setQueueingAnalysis] = useState(false);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [loading, setLoading] = useState(false);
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
  const selectedProjectRef = useRef<string | null>(null);
  const selectionRevisionRef = useRef(0);
  const projectSubmittingRef = useRef(false);
  const submittingRef = useRef(false);
  const analysisSubmittingRef = useRef(false);
  const savingRef = useRef(new Set<string>());
  const selectedProject =
    projects.find((project) => project.id === selectedProjectId) ?? null;
  const selectedActive =
    isActive(runs.find((run) => run.id === selectedId)) ||
    (detail?.id === selectedId && isActive(detail));
  const hasActiveRuns = runs.some(isActive) || selectedActive;
  const selectProject = useCallback((id: string | null) => {
    if (selectedProjectRef.current === id) return;
    selectedProjectRef.current = id;
    selectionRevisionRef.current++;
    setSelectedProjectId(id);
    setSelectedId(null);
    setExecutionId(null);
    setDetail(null);
    setRuns([]);
    setLoading(Boolean(id));
    setHistoryError(null);
    setDetailError(null);
    setActionError(null);
    setCreationError(null);
  }, []);
  const refreshHistory = useCallback(() => {
    setProjectRevision((value) => value + 1);
    setHistoryRevision((value) => value + 1);
  }, []);
  const refreshProjects = useCallback(() => {
    setProjectRevision((value) => value + 1);
  }, []);
  const refresh = useCallback(() => {
    setActionError(null);
    setProjectError(null);
    setLoading(Boolean(selectedProjectRef.current));
    setProjectRevision((value) => value + 1);
    setHistoryRevision((value) => value + 1);
    setProviderRevision((value) => value + 1);
    setDetailRevision((value) => value + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void request<{ projects: Project[] }>("/api/projects", {
      signal: controller.signal,
    })
      .then(({ projects: items }) => {
        if (controller.signal.aborted) return;
        setProjects(items);
        setProjectError(null);
        if (!items.some((project) => project.id === selectedProjectRef.current))
          selectProject(
            items.find((project) => !project.archivedAt)?.id ??
              items[0]?.id ??
              null,
          );
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setProjectError(errorMessage(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setProjectsLoading(false);
      });
    return () => controller.abort();
  }, [projectRevision, selectProject]);

  // Provider configuration changes only on explicit refresh, never with progress
  // polling or project/run selection. Ignore requests superseded by a new action.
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
    if (!selectedProjectId) return;
    const controller = new AbortController();
    void request<{ runs: RunSummary[] }>(
      `/api/runs?projectId=${encodeURIComponent(selectedProjectId)}`,
      { signal: controller.signal },
    )
      .then((history) => {
        if (controller.signal.aborted) return;
        setRuns(history.runs);
        setSelectedId((id) =>
          history.runs.some((run) => run.id === id)
            ? id
            : (history.runs[0]?.id ?? null),
        );
        setHistoryError(null);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setHistoryError(errorMessage(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [selectedProjectId, historyRevision]);

  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    void request<RunDetail>(detailUrl(selectedId, executionId), {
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
  }, [selectedId, selectedProjectId, executionId, detailRevision]);

  useEffect(() => {
    if (!selectedProjectId || !hasActiveRuns || loading) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const history = await request<{ runs: RunSummary[] }>(
          `/api/runs?projectId=${encodeURIComponent(selectedProjectId)}`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        // Fetch final detail too when history first reports completion.
        if (
          selectedId &&
          (selectedActive ||
            isActive(history.runs.find((run) => run.id === selectedId)))
        ) {
          try {
            const run = await request<RunDetail>(
              detailUrl(selectedId, executionId),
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
        // Schedule after completion so requests cannot overlap. Terminal runs
        // and analysis executions stop polling through the effect cleanup.
        if (!controller.signal.aborted) timer = setTimeout(poll, 1000);
      }
    };
    timer = setTimeout(poll, 1000);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [
    selectedProjectId,
    hasActiveRuns,
    selectedActive,
    selectedId,
    executionId,
    loading,
    historyRevision,
    detailRevision,
  ]);

  const selectRun = (id: string) => {
    setDetailError(null);
    if (id === selectedId) setDetailRevision((value) => value + 1);
    else {
      selectionRevisionRef.current++;
      setExecutionId(null);
      setSelectedId(id);
    }
  };

  const createProject = async (
    input: Pick<
      Project,
      | "brandName"
      | "brandUrl"
      | "description"
      | "prompts"
      | "region"
      | "competitorBrands"
    >,
  ): Promise<boolean> => {
    if (projectSubmittingRef.current) return false;
    projectSubmittingRef.current = true;
    setProjectSubmitting(true);
    setProjectCreationError(null);
    try {
      const created = await request<Project>("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brandName: input.brandName.trim(),
          brandUrl: input.brandUrl.trim(),
          description: input.description.trim(),
          prompts: input.prompts.map((prompt) => prompt.trim()),
          region: input.region ?? null,
          competitorBrands: input.competitorBrands ?? [],
        }),
      });
      setProjects((items) => [created, ...items]);
      selectProject(created.id);
      return true;
    } catch (error) {
      setProjectCreationError(errorMessage(error));
      return false;
    } finally {
      projectSubmittingRef.current = false;
      setProjectSubmitting(false);
    }
  };

  const updateProject = async (
    input: Pick<
      Project,
      "description" | "prompts" | "region" | "competitorBrands"
    >,
  ): Promise<boolean> => {
    if (
      !selectedProjectId ||
      selectedProject?.archivedAt ||
      projectSubmittingRef.current
    )
      return false;
    const projectId = selectedProjectId;
    projectSubmittingRef.current = true;
    setProjectSubmitting(true);
    setProjectCreationError(null);
    try {
      const updated = await request<Project>(
        `/api/projects/${encodeURIComponent(projectId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            description: input.description.trim(),
            prompts: input.prompts.map((prompt) => prompt.trim()),
            region: input.region ?? null,
            competitorBrands: input.competitorBrands ?? [],
          }),
        },
      );
      setProjects((items) =>
        items.map((item) => (item.id === projectId ? updated : item)),
      );
      return true;
    } catch (error) {
      if (selectedProjectRef.current === projectId)
        setProjectCreationError(errorMessage(error));
      return false;
    } finally {
      projectSubmittingRef.current = false;
      setProjectSubmitting(false);
    }
  };

  const setProjectArchived = async (archived: boolean) => {
    if (!selectedProjectId || projectSubmittingRef.current) return;
    projectSubmittingRef.current = true;
    setProjectSubmitting(true);
    setActionError(null);
    try {
      const updated = await request<Project>(
        `/api/projects/${encodeURIComponent(selectedProjectId)}${archived ? "" : "/restore"}`,
        { method: archived ? "DELETE" : "POST" },
      );
      setProjects((items) =>
        items.map((item) => (item.id === updated.id ? updated : item)),
      );
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      projectSubmittingRef.current = false;
      setProjectSubmitting(false);
    }
  };

  const createRun = async (
    input: Pick<RunInput, "prompts" | "providers">,
  ): Promise<boolean> => {
    if (
      submittingRef.current ||
      !selectedProjectId ||
      selectedProject?.archivedAt
    )
      return false;
    const projectId = selectedProjectId;
    submittingRef.current = true;
    setSubmitting(true);
    setCreationError(null);
    try {
      const created = await request<{ id: string }>("/api/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...input, projectId }),
      });
      setProjects((items) =>
        items.map((project) =>
          project.id === projectId
            ? { ...project, runCount: project.runCount + 1 }
            : project,
        ),
      );
      if (selectedProjectRef.current === projectId) {
        setDetailError(null);
        setSelectedId(created.id);
        setExecutionId(null);
        setLoading(true);
        setHistoryRevision((value) => value + 1);
      }
      return true;
    } catch (error) {
      if (selectedProjectRef.current === projectId)
        setCreationError(errorMessage(error));
      return false;
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const enqueueAnalysis = async (includeInternalLinks: boolean) => {
    if (
      !selectedId ||
      selectedProject?.archivedAt ||
      analysisSubmittingRef.current
    )
      return;
    const projectId = selectedProjectId;
    const runId = selectedId;
    const selectionRevision = selectionRevisionRef.current;
    analysisSubmittingRef.current = true;
    setQueueingAnalysis(true);
    setActionError(null);
    try {
      await request<{ id: string }>(
        `/api/runs/${encodeURIComponent(runId)}/analyses`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ includeInternalLinks }),
        },
      );
      if (selectedProjectRef.current !== projectId) return;
      if (selectionRevisionRef.current === selectionRevision)
        setExecutionId(null);
      setRuns((items) =>
        items.map((run) =>
          run.id === runId ? { ...run, analysisStatus: "queued" } : run,
        ),
      );
      setDetailRevision((value) => value + 1);
      setHistoryRevision((value) => value + 1);
    } catch (error) {
      if (selectedProjectRef.current === projectId)
        setActionError(errorMessage(error));
    } finally {
      analysisSubmittingRef.current = false;
      setQueueingAnalysis(false);
    }
  };

  const updateClaim = async (id: string, override: Claim["override"]) => {
    if (savingRef.current.has(id)) return;
    const projectId = selectedProjectId;
    savingRef.current.add(id);
    setSavingClaims(new Set(savingRef.current));
    setActionError(null);
    try {
      await request<{ ok: boolean }>(`/api/claims/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ override }),
      });
      if (selectedProjectRef.current !== projectId) return;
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
      if (selectedProjectRef.current === projectId)
        setActionError(errorMessage(error));
    } finally {
      savingRef.current.delete(id);
      setSavingClaims(new Set(savingRef.current));
    }
  };

  return {
    projects,
    refreshProjects,
    selectedProject,
    selectedProjectId,
    selectProject,
    projectsLoading,
    createProject,
    updateProject,
    projectSubmitting,
    projectCreationError,
    clearProjectCreationError: () => setProjectCreationError(null),
    archiveProject: () => setProjectArchived(true),
    restoreProject: () => setProjectArchived(false),
    runs,
    capabilities,
    selectedId,
    setSelectedId: selectRun,
    detail,
    loading: loading || projectsLoading,
    autoUpdating: hasActiveRuns,
    error:
      actionError ??
      projectError ??
      historyError ??
      providerError ??
      detailError,
    detailError,
    creationError,
    clearCreationError: () => setCreationError(null),
    submitting,
    savingClaims,
    createRun,
    enqueueAnalysis,
    selectExecution: (id: string) => {
      selectionRevisionRef.current++;
      setExecutionId(id);
      setDetailError(null);
      setDetailRevision((value) => value + 1);
    },
    analysing:
      queueingAnalysis ||
      runs.some((run) => run.id === selectedId && Boolean(run.analysisStatus)),
    updateClaim,
    refresh,
    refreshHistory,
  };
}

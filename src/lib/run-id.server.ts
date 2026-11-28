const RUN_ID_HEADER = "X-Lovable-AIG-Run-ID";

export function createRunIdFetch(initialRunId?: string) {
  let runId = initialRunId?.trim() || undefined;
  let resolveRunId: (value: string | undefined) => void = () => {};
  const ready = new Promise<string | undefined>((resolve) => {
    resolveRunId = resolve;
  });
  let resolved = Boolean(runId);
  return {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      if (runId) headers.set(RUN_ID_HEADER, runId);
      try {
        const response = await fetch(input, { ...init, headers });
        runId ||= response.headers.get(RUN_ID_HEADER)?.trim() || undefined;
        if (!resolved) {
          resolved = true;
          resolveRunId(runId);
        }
        return response;
      } catch (error) {
        if (!resolved) {
          resolved = true;
          resolveRunId(undefined);
        }
        throw error;
      }
    },
    getRunId: () => runId,
    waitForRunId: () => (runId ? Promise.resolve(runId) : ready),
  };
}

export async function withRunId(
  response: Response,
  runIdFetch: ReturnType<typeof createRunIdFetch>,
) {
  const runId = await runIdFetch.waitForRunId();
  if (!runId) return response;
  const headers = new Headers(response.headers);
  headers.set(RUN_ID_HEADER, runId);
  headers.set("Access-Control-Expose-Headers", RUN_ID_HEADER);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

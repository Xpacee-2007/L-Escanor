# L-Escanor Technical Audit

Audit date: 2026-11-26

## Scope and working-tree state

This was a read-only audit of the existing repository. No application source was changed during the audit.

Pre-existing working-tree changes observed:

- Modified: `src/lib/l-escanor-prompt-rechecker.server.ts`
- Untracked: `src/lib/l-escanor-prompt-rechecker.server.ts.before-safe-fix`

## Architecture

- React 19 and TypeScript, using Vite 8 with TanStack Start, TanStack Router, and TanStack Query.
- Tailwind CSS 4, Radix/shadcn-style UI components, Lucide icons, and Motion.
- AI SDK with `ai-sdk-ollama`; Qwen 2.5 7B serves text and Qwen 2.5 VL 3B serves image requests.
- Browser `localStorage` stores chat threads, memories, and local performance telemetry.
- Vitest/JSDOM provides unit tests. There is no database, account system, durable server state, or cloud-model fallback.

The source currently calls Ollama directly from server routes. This conflicts with the repository instruction that describes a server-only Lovable AI Gateway boundary.

## Implemented features

| Capability                                          | Main locations                                                                                       |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Route-derived, browser-local chat threads           | `src/routes/chat.$threadId.tsx`, `src/lib/l-escanor-storage.ts`, `src/components/l-escanor-chat.tsx` |
| Streaming local Qwen chat                           | `src/lib/l-escanor-chat.server.ts`                                                                   |
| Qwen VL image route                                 | `src/lib/l-escanor-chat.server.ts`                                                                   |
| Deterministic arithmetic and length/mass conversion | `src/lib/l-escanor-router.ts`                                                                        |
| Rule-based task classification/routing telemetry    | `src/lib/l-escanor-policy.ts`, `src/lib/l-escanor-performance.ts`                                    |
| Local performance dashboard                         | `src/routes/performance.tsx`                                                                         |
| Local memory CRUD, retrieval, and prompt context    | `src/routes/memory.tsx`, `src/lib/l-escanor-memory.ts`, `src/lib/l-escanor-chat.server.ts`           |
| Voice input/output with browser speech APIs         | `src/lib/l-escanor-voice.ts`, `src/components/l-escanor-chat.tsx`                                    |
| Calculator, unit converter, text analyzer tools     | `src/lib/l-escanor-tools.ts`                                                                         |
| Agent planning, permission checks, approval flow    | `src/lib/l-escanor-agent-*.ts`, `src/routes/api/agent*.ts`                                           |
| Local Prompt Builder                                | `src/components/l-escanor-chat.tsx`                                                                  |
| Prompt Rechecker API                                | `src/routes/api/prompt-recheck.ts`, `src/lib/l-escanor-prompt-rechecker.server.ts`                   |

## Partial or incomplete capabilities

- Prompt Rechecker is backend-only: there is no frontend caller, button, result view, or normal user workflow.
- Routing is deterministic/heuristic, not adaptive or learning from telemetry.
- Token savings are character-based estimates, not measured model-token usage, cost, or benchmark results.
- The displayed Qwen fallback is a deterministic-route fallback, not a model-service failover.
- Image requests reach Qwen VL, but images are not rendered in messages and are deliberately removed from persisted history.
- The agent tools exist, but arithmetic/conversion normally complete before the agent path; approval is mainly reachable through text analysis.
- `src/lib/run-id.server.ts` has no callers.

## Defects, security, and reliability risks

1. `handleEscanorChat` has no malformed-JSON handling, message/payload limits, message-part validation, or thread-ID limits. The anonymous model endpoint also has no rate limiting.
2. Agent approvals use an unbounded in-memory global map, are not tied to a session or thread, are lost on restart, and are unreliable across multiple server instances.
3. Failed recognised tool requests stop instead of falling through to Qwen. For example, an unsupported conversion can show a tool error rather than use the language model.
4. Thread storage is unbounded and `writeThreads` does not handle `localStorage` quota/availability failures.
5. Ollama uses an implicit local endpoint, has no health check, and has no documented supported deployment model. A hosted runtime normally cannot access a visitor's local Ollama instance.
6. `error-capture.ts` globally replaces `console.error` and retains only one error, which can cross-associate errors under concurrent SSR requests.
7. Client and server chat code retain debug logging, including attachment URL prefixes.
8. Approval-completed operations are not recorded in performance telemetry.
9. `threads.sort(...)` mutates React state during rendering.

## UI and accessibility issues

- Prompt Builder is visible while Prompt Rechecker is invisible.
- Sent images do not appear in conversation history and cannot be restored after re-opening a thread.
- `disabled={!busy && false}` is always false, so Send appears enabled while a request is active.
- Thread deletion has no confirmation or undo; memory deletion does.
- Memory and Prompt Builder fields rely on placeholders rather than associated visible labels.
- The mobile sidebar has no dialog semantics or focus trap.
- The voice audition claims a particular Google voice even though the implementation may fall back to another voice.
- `l-escanor-chat.tsx` is a 916-line component combining unrelated responsibilities, increasing regression risk.

## Tests and build status

- `npm run test`: passed, 8 files and 71 tests.
- `npx tsc --noEmit`: passed.
- `npm run lint`: failed with 3,163 errors and 13 warnings, primarily Prettier formatting/CRLF issues. `routeTree.gen.ts` is not excluded from ESLint despite being generated.
- `npm audit --omit=dev --offline --json`: reported zero production vulnerabilities; this was an offline result, not a fresh network audit.
- Production build was not run because the audit's read-only scope prohibited generated output. Build status remains unverified.

Tests cover pure routing, memory, tools, permissions, agent executor logic, memory validation, and basic route matching. They do not cover Prompt Rechecker, API handlers, approval lifecycle, streamed Ollama responses, vision flow, storage failures, accessibility, or rendered chat interactions. No coverage threshold is configured.

## Documentation and submission readiness

- `README.md` only contains the project title.
- Missing: Ollama/model setup, required Qwen models, browser support, hardware requirements, deployment model, privacy/storage policy, recovery guidance, test/build instructions, CI, and license.
- The project has both Bun and npm lockfiles but no declared package-manager choice.
- The package name is still `tanstack_start_ts`.
- Tracked submission clutter includes `src/components/l-escanor-chat.tsx.prompt-builder-backup`, `src/lib/Member 1 — Project Lead, System Arc.txt`, and `vision-test.png`.
- The roadmap claims desktop/mobile verification without automated evidence in the repository.

## Minimal priority plan

1. Wire the existing Prompt Rechecker into the UI and add API/behavior tests without removing local Qwen support.
2. Bound and validate chat requests, handle invalid JSON and storage failures, add cancellation, and fix failed-tool fallback to Qwen.
3. Make approvals session-bound, expiring, cleaned up, and durable; otherwise document the single-instance limitation.
4. Define/document the Ollama deployment model, add health/error handling, and reconcile the direct Ollama code with the stated Gateway boundary.
5. Fix image-history display, active-request submit state, accessible labels, voice-label accuracy, and deletion confirmation.
6. Normalize formatting and ESLint configuration until lint passes; add a `typecheck` script and ignore generated files correctly.
7. Add endpoint/UI tests, then run a clean production build after approval.
8. Replace the minimal README and deliberately clean or retain submission artifacts.

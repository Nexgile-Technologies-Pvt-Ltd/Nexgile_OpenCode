/**
 * @nexgile/platform-client/internal: schemas of the runner's internal API (`/internal/v1/runner/…`, PLT-15), the
 * service list the runner reads at start (RUN-01), the runner access token's claims (PLT-09) and the runner
 * events registry (PLT-15, started by RUN-05). Import it by this subpath only; it is not part of the main entry,
 * so the web app's bundle never carries it. The same import rules as `src/` apply (relative paths and zod only).
 */
export * from './platform-services.ts'
export * from './runner-token.ts'
export * from './runner-control.ts'
export * from './runner-events.ts'

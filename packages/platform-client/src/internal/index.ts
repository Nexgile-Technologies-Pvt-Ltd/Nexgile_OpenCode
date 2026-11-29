/**
 * @nexgile/platform-client/internal: schemas of the runner's internal API (`/internal/v1/runner/…`, PLT-15) and the
 * service list the runner reads at start (RUN-01). Import it by this subpath only; it is not part of the main entry,
 * so the web app's bundle never carries it. The same import rules as `src/` apply (relative paths and zod only).
 */
export * from './platform-services.ts'

/**
 * SHW-2: a thread whose pull request is open gets an address for its app, when its workstream says so. The runner asks for it, because it knows of the
 * request; the platform decides, by the organisation's rules, whether there is one and who may open it.
 *
 * POST /internal/v1/runner/previews   runner.previews.create   the session token (PLT-15)
 *
 * Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { PreviewAppOwner, PreviewPort } from './preview-calls.ts'

/** The internal route, under `/internal/v1/runner/`. */
export const RUNNER_PREVIEWS_ROUTE = 'previews'

export const RunnerPreviewRequest = z.strictObject({
  sessionId: PreviewAppOwner,
  owner: PreviewAppOwner,
  port: PreviewPort,
  title: z.string().max(200),
  command: z.string().max(500),
  branch: z.string().max(300).optional(),
})
export type RunnerPreviewRequest = z.infer<typeof RunnerPreviewRequest>

/** Null: the organisation shares no apps, or somebody shared this one already as they wanted it. */
export const RunnerPreviewResponse = z.strictObject({ preview: z.strictObject({ url: z.string().max(400), until: z.iso.datetime() }).nullable() })
export type RunnerPreviewResponse = z.infer<typeof RunnerPreviewResponse>

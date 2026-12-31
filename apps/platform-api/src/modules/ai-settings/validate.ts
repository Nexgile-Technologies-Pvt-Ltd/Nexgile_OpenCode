/**
 * WEB-17's checks of a shared AI connection beyond the route schemas: the preset and base URL by RUN-11's cloud rules
 * (`orgConnectionProblems`, shared with the web app's form, so both refuse with the same reason keys), and the
 * workspace scope. A refusal is 400 `validation_failed` with one `{ path, message }` per problem, `message` being the
 * reason key.
 *
 * `DEV_ENDPOINT_HOSTS`: in development and test the local stack's fake model (`127.0.0.1:4120`,
 * `host.docker.internal:4120`) passes the address check, as RUN-11's runner lets it (`NEXGILE_DEV_ENDPOINT_HOSTS`'s
 * default) and the web app's form does in development builds; never in staging or production.
 */
import type { AiModelDetails, ValidationIssue } from '@nexgile/platform-client'
import { orgConnectionProblems, orgConnectionTakesModelDetails, type OrgConnectionShape } from '@nexgile/shared/config/org-ai-connections'
import type { NexgileEnv } from '../../config.ts'
import { ApiError } from '../../http/errors.ts'

export const DEV_ENDPOINT_HOSTS: readonly string[] = Object.freeze(['127.0.0.1:4120', 'host.docker.internal:4120'])

/** The address exceptions of an environment (none outside development and test). */
export function endpointHostsFor(env: NexgileEnv): readonly string[] | undefined {
  return env === 'development' || env === 'test' ? DEV_ENDPOINT_HOSTS : undefined
}

/** The problems of a connection's provider fields, as `validation_failed` details. */
export function connectionIssues(shape: OrgConnectionShape, env: NexgileEnv): ValidationIssue[] {
  const allowHosts = endpointHostsFor(env)
  return orgConnectionProblems(shape, allowHosts ? { allowHosts } : {}).map((p) => ({ path: `body.${p.field}`, message: p.reasonKey }))
}

const pricesOf = ({ inputPrice, outputPrice, cachedInputPrice }: AiModelDetails): AiModelDetails => ({
  ...(inputPrice !== undefined ? { inputPrice } : {}),
  ...(outputPrice !== undefined ? { outputPrice } : {}),
  ...(cachedInputPrice !== undefined ? { cachedInputPrice } : {}),
})

/**
 * What is kept of the details of a connection's models: only of models it lists; of a provider's own models, which are known by their names, only the
 * prices of the organisation's contract. An entry that says nothing is left out.
 */
export function modelDetailsFor(shape: { presetId: string; baseUrl: string | null; models: readonly string[] }, details: Readonly<Record<string, AiModelDetails>> | null | undefined): Record<string, AiModelDetails> {
  if (!details) return {}
  const listed = new Set(shape.models)
  const takesAll = orgConnectionTakesModelDetails(shape)
  const kept = takesAll ? details : Object.fromEntries(Object.entries(details).map(([model, of]) => [model, pricesOf(of)]))
  // A connection that lists no models offers all of its provider's
  return Object.fromEntries(Object.entries(kept).filter(([model, of]) => (listed.has(model) || (!takesAll && listed.size === 0)) && Object.keys(of).length > 0))
}

/** The problems of a workspace scope: `selected` names at least one workspace, `all` names none. */
export function scopeIssues(scope: 'all' | 'selected', workspaceIds: readonly string[] | undefined): ValidationIssue[] {
  if (scope === 'selected' && (workspaceIds?.length ?? 0) === 0) return [{ path: 'body.workspaceIds', message: 'web.settings.ai.chooseWorkspaces' }]
  if (scope === 'all' && (workspaceIds?.length ?? 0) > 0) return [{ path: 'body.workspaceIds', message: 'must be empty when workspaceScope is all' }]
  return []
}

/** Throws 400 `validation_failed` with the issues, if any. */
export function refuseIssues(issues: readonly ValidationIssue[]): void {
  if (issues.length > 0) throw new ApiError('validation_failed', undefined, { details: issues })
}

/** The last four characters of a key, for owners and admins. */
export function last4(apiKey: string): string {
  return apiKey.slice(-4)
}

/** A list without repeated entries, order kept (`null` stays `null`). */
export function uniqueList(list: readonly string[] | null): string[] | null {
  return list === null ? null : [...new Set(list)]
}

/**
 * ACC-2: an organisation's AI connection, shared with all its workspaces and named the workspaces' default, made through
 * the AI settings routes (WEB-17) as an owner or admin makes it in the web app. Agent jobs and Ask the agent refuse to
 * start without one (409 `agent_not_ready`; an automation's job ends `refused` / `no_ai_connection`), so the tests of
 * the Specs agent make one first.
 *
 * The key is a `guardedValue()`: the world's `close()` checks that it is in no log line, job payload or audit row.
 */
import { guardedValue } from './secret-guard.ts'
import type { Answer, Person, WorldApp } from './two-orgs.ts'

export interface SharedAiConnection {
  id: string
  slug: string
  name: string
  /** The connection's `version`, for a `PATCH` (`expectedVersion`). */
  version: number
}

let n = 0

async function ok(answer: Promise<Answer>, what: string, status = 200): Promise<Answer> {
  const res = await answer
  if (res.status !== status) throw new Error(`${what} answered ${res.status} ${res.text}`)
  return res
}

/**
 * Makes a connection of `orgId` shared with all its workspaces (or with `workspaceScope` `selected` and
 * `workspaceIds`), and makes it the default of the organisation's AI policy unless `asDefault` is false.
 * `who` is an owner or admin of the organisation.
 */
export async function shareAiConnection(
  app: Pick<WorldApp, 'call'>,
  who: Person,
  orgId: string,
  options: { slug?: string; name?: string; workspaceScope?: 'all' | 'selected'; workspaceIds?: string[]; asDefault?: boolean } = {},
): Promise<SharedAiConnection> {
  const k = ++n
  const slug = options.slug ?? `agent-ai-${k}`
  const name = options.name ?? `Agent AI ${k}`
  const scope = options.workspaceScope ?? 'all'
  const created = await ok(
    app.call(who, 'POST', `/api/v1/orgs/${orgId}/ai-connections`, {
      slug,
      name,
      presetId: 'deepseek',
      providerType: 'pi',
      models: ['deepseek-chat'],
      defaultModel: 'deepseek-chat',
      apiKey: guardedValue(),
      workspaceScope: scope,
      ...(scope === 'selected' ? { workspaceIds: options.workspaceIds ?? [] } : {}),
    }),
    'creating the AI connection',
    201,
  )
  if (options.asDefault !== false) await setDefaultAiConnection(app, who, orgId, slug)
  // the first one of an organisation becomes the default by itself
  else if ((await ok(app.call(who, 'GET', `/api/v1/orgs/${orgId}/ai-policy`), 'reading the AI policy')).body.policy.defaultConnectionSlug === slug) await setDefaultAiConnection(app, who, orgId, null)
  return { id: created.body.connection.id as string, slug, name, version: created.body.connection.version as number }
}

/** Names `slug` (or null: none) the default connection of `orgId`'s AI policy, keeping the rest of the policy. */
export async function setDefaultAiConnection(app: Pick<WorldApp, 'call'>, who: Person, orgId: string, slug: string | null): Promise<void> {
  const path = `/api/v1/orgs/${orgId}/ai-policy`
  const { version, updatedAt: _updatedAt, ...policy } = (await ok(app.call(who, 'GET', path), 'reading the AI policy')).body.policy
  await ok(app.call(who, 'PUT', path, { ...policy, expectedVersion: version, defaultConnectionSlug: slug }), 'saving the AI policy')
}

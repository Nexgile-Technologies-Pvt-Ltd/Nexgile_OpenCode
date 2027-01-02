/**
 * A place that makes business systems for one test of a package or for one try of a draft: all of them once more, with a state of their own.
 * docs/agents/tests.md says what it has to answer. The made-up systems of `bun run agents:dev` are one.
 */
import { z } from 'zod'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import type { GivenAccount } from '@nexgile/agent-runtime/connectors/person'
import { CannotTest } from '@nexgile/agent-runtime/evals'
import { startOf } from '@nexgile/agent-spec/cut'
import type { ConnectionSettings, TestWorlds } from './connectors-part.ts'
import type { Fetch } from './sign-in/service.ts'

/** How long it may take for one answer. */
const ANSWER_MS = 10_000

const WorldSchema = z.object({ id: z.string().min(1).max(200), url: z.url(), urls: z.record(z.string(), z.url()) })
export type World = z.infer<typeof WorldSchema>

/** `start`: what its systems begin with. One that is not named begins as the place says. */
export const openWorld = (fetch: Fetch, place: string, start: JsonObject): Promise<World> => askPlace(fetch, WorldSchema, 'POST', place, { start })

/** One that is not there any more is as good as one that is taken away now. */
export async function closeWorld(fetch: Fetch, place: string, id: string): Promise<void> {
  await askPlace(fetch, z.unknown(), 'DELETE', `${place.replace(/\/$/, '')}/${encodeURIComponent(id)}`, undefined, 404)
}

/** Where a connection leads in a world. */
export function urlIn(urls: World['urls'], { name, test: { worlds, system } }: Pick<ConnectionSettings, 'name'> & { test: TestWorlds }): string {
  if (!Object.hasOwn(urls, system)) throw new CannotTest('no_such_system', `${worlds} makes no system "${system}", which the connection "${name}" names. It makes ${Object.keys(urls).join(', ')}.`)
  return urls[system]!
}

/** As a sign-in service gives it. */
const AccountSchema = z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1).optional(), expires_in: z.number().positive().optional() })

/** The access of somebody who has an account of their own at one of its systems, as if they had agreed to it. */
export async function accountIn(fetch: Fetch, { url }: Pick<World, 'url'>, system: string, account: string): Promise<GivenAccount> {
  const given = await askPlace(fetch, AccountSchema, 'POST', `${url}/_dev/accounts`, { system, account })
  return { access: given.access_token, refresh: given.refresh_token ?? null, seconds: given.expires_in ?? null }
}

/** `alsoFine`: a status that is no failure here, beside those from 200 to 299. */
export async function askPlace<T>(fetch: Fetch, shape: z.ZodType<T>, method: string, url: string, body?: JsonObject, alsoFine?: number): Promise<T> {
  let response: Response
  let text: string
  try {
    response = await fetch(url, { method, ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), signal: AbortSignal.timeout(ANSWER_MS) })
    text = await response.text()
  } catch (error) {
    throw new CannotTest('systems_away', `${url}, where the systems for tests are, does not answer (${(error as { code?: string }).code ?? (error as Error).name}).`)
  }
  const answer = jsonIn(text)
  // its own sentence says best what is wrong with a start or an order
  if (!response.ok && response.status !== alsoFine) throw new CannotTest('refused_by_systems', `${url} answers ${response.status}: ${startOf(String((answer as { error?: unknown } | null)?.error ?? text), 500)}`)
  const read = shape.safeParse(answer)
  if (!read.success) throw new CannotTest('systems_differ', `${url} does not answer as docs/agents/tests.md says: ${read.error.issues[0]!.path.join('.')} ${read.error.issues[0]!.message}`)
  return read.data
}

function jsonIn(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/**
 * SRC-2 (#893): what a check of a connection does: sign in, then read each chosen place, with one item in it.
 *
 * - A sign-in that fails, a host that cannot be reached or a wait that is asked for ends the check with that problem.
 * - A place the app or the account may not read is no error of the check: its `access` is `none`, and the person sees
 *   which one. When not one of the chosen places can be read, the connection reads nothing: `places_closed`.
 * - A document system answers the same for a place that does not exist and for one it hides from us (404), and SharePoint
 *   403 for a site without the app's role: both are `none`.
 */
import type { KnowledgeConnectionProblem } from '@nexgile/platform-client'
import type { SafeResponse } from '../../http/safe-fetch.ts'
import { ConnectionProblem, type StoredPlace } from './kinds.ts'
import type { ConnectionSession } from './session.ts'

/** Places read at the same time. */
const AT_ONCE = 4
/** Spaces named in one request. */
const SPACES_PER_CALL = 25

export interface CheckResult {
  places: StoredPlace[]
  /** Null: the connection works for at least one of its places, or has none yet. */
  problem: KnowledgeConnectionProblem | null
}

const text = (value: unknown, max: number): string | null => (typeof value === 'string' && value.trim() ? value.replace(/\p{Cc}/gu, ' ').trim().slice(0, max) : null)

function objectOf(res: SafeResponse): Record<string, unknown> | null {
  try {
    const value = res.json()
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}
const listOf = (value: unknown): Array<Record<string, unknown>> => (Array.isArray(value) ? value.filter((v) => v && typeof v === 'object') : [])

async function eachOf<T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await run(items[i]!)
      }
    }),
  )
  return out
}

const closed = (place: StoredPlace): StoredPlace => ({ ...place, access: 'none' })

// ── SharePoint ───────────────────────────────────────────────────────────────

/** `GET /sites/{host}:/{path}`, the documented way to a site by its address. */
export function sitePath(ref: string): string {
  const url = new URL(ref)
  return url.pathname === '/' ? `/sites/${url.hostname}` : `/sites/${url.hostname}:${url.pathname}`
}

async function readSite(session: ConnectionSession, place: StoredPlace): Promise<StoredPlace> {
  const res = await session.request(`${sitePath(place.ref)}?$select=id,displayName,name,webUrl`)
  const site = res.status === 200 ? objectOf(res) : null
  const id = text(site?.id, 200)
  if (!site || !id) return closed(place)
  const found = { ...place, id, name: text(site.displayName, 255) ?? text(site.name, 255) }
  // one item of its first library; a site without one is read all the same
  const item = await session.request(`/sites/${encodeURIComponent(id)}/drive/root/children?$top=1&$select=id`)
  return item.status === 200 || item.status === 404 ? { ...found, access: 'read' } : closed(found)
}

async function checkSharePoint(session: ConnectionSession): Promise<StoredPlace[]> {
  await session.signIn()
  return eachOf(session.config.places, (place) => readSite(session, place))
}

// ── Confluence ───────────────────────────────────────────────────────────────

/** The answer of a listing, or the problem: another program answers at the address, or the account may not list spaces at all. */
function spacesOf(res: SafeResponse): Array<Record<string, unknown>> {
  if (res.status === 403) throw new ConnectionProblem('rights_missing', 'The account may not read spaces.')
  const answer = res.status === 200 ? objectOf(res) : null
  if (!answer || !Array.isArray(answer.results)) throw new ConnectionProblem('not_confluence', 'What answers at this address is not Confluence.')
  return listOf(answer.results)
}

async function checkConfluence(session: ConnectionSession): Promise<StoredPlace[]> {
  const { places } = session.config
  const cloud = session.kind === 'confluence_cloud'
  if (cloud) await session.signIn()
  else {
    // a Data Center that lets anybody in answers a listing without an account too: ask who we are first
    const me = await session.request('/rest/api/user/current')
    const who = me.status === 200 ? objectOf(me) : null
    if (!who || typeof who.type !== 'string') throw new ConnectionProblem(me.status === 403 ? 'credential_refused' : 'not_confluence', me.status === 403 ? 'Confluence refused the token.' : 'What answers at this address is not Confluence.')
    if (who.type === 'anonymous') throw new ConnectionProblem('credential_refused', 'Confluence refused the token.')
  }
  // people write a key in small letters; the document system may not read `shop` as `SHOP`, so both are asked for
  const found = new Map<string, { id: string; name: string | null; key: string }>()
  // without a place, one listing still shows that the token works
  for (let i = 0; i === 0 || i < places.length; i += SPACES_PER_CALL) {
    const keys = [...new Set(places.slice(i, i + SPACES_PER_CALL).flatMap((p) => (p.ref.startsWith('~') ? [p.ref] : [p.ref, p.ref.toUpperCase()])))].map(encodeURIComponent)
    const path = cloud
      ? `/api/v2/spaces?limit=${keys.length || 1}${keys.length ? `&keys=${keys.join(',')}` : ''}`
      : `/rest/api/space?limit=${keys.length || 1}${keys.map((k) => `&spaceKey=${k}`).join('')}`
    for (const space of spacesOf(await session.request(path))) {
      const key = text(space.key, 255)
      const id = typeof space.id === 'number' ? String(space.id) : text(space.id, 100)
      if (!key || !id) continue
      const known = { id, name: text(space.name, 255), key }
      found.set(key, known)
      if (!found.has(key.toLowerCase())) found.set(key.toLowerCase(), known)
    }
  }
  return eachOf(places, async (place) => {
    const space = found.get(place.ref) ?? found.get(place.ref.toLowerCase())
    if (!space) return closed(place)
    const known = { ...place, ref: space.key, id: space.id, name: space.name }
    const pages = await session.request(cloud ? `/api/v2/spaces/${encodeURIComponent(space.id)}/pages?limit=1` : `/rest/api/content?type=page&limit=1&spaceKey=${encodeURIComponent(space.key)}`)
    return pages.status === 200 ? { ...known, access: 'read' as const } : closed(known)
  })
}

/** Signs in and reads the chosen places; throws the `ConnectionProblem` when the connection itself does not work. */
export async function checkConnection(session: ConnectionSession): Promise<CheckResult> {
  const places = session.kind === 'sharepoint' ? await checkSharePoint(session) : await checkConfluence(session)
  return { places, problem: places.length > 0 && places.every((p) => p.access !== 'read') ? 'places_closed' : null }
}

/**
 * The space of a Confluence Data Center in the network that approved specs are published to, as this relay lets Nexgile use it
 * (docs/specs/connect-relay.md#publish-to-a-confluence-in-your-network, docs/adr/0031-relay-inside-the-company-network.md).
 *
 * - **What may be asked** is what `readConfluenceRequest` knows (apps/platform-api/src/relay/confluence-requests.ts): to make a page, to
 *   change its title and text, and to attach a picture, in the one space that the relay's file names. Whose space a page is in, this looks
 *   up in Confluence itself, also of the page that a new one is put under.
 * - **A page of another space** is answered as one that is not there, whatever the account could do with it.
 * - **Of the account** nothing is told but that Confluence let it in, and of the space its name, its number, its address and its home page.
 *
 * What the relay reads for Nexgile (../confluence.ts) is a line of its own in the file, with a token of its own that needs no right to write.
 */
import type { RelayTracker } from '@nexgile/platform-client/schemas/relay'
import { pictureOf, readConfluenceRequest } from '../../../platform-api/src/relay/confluence-requests.ts'
import type { PublishConfig } from '../config.ts'
import { failureOf, GitFailure } from '../git/failure.ts'
import type { GitAnswer, GitOrder, GitProblem } from '../git/server.ts'
import type { Network } from '../network.ts'
import { FIRST_BYTE_MS, obj, restOf, text } from '../rest.ts'

export type SpaceProblem = GitProblem | 'not_confluence'

export interface SpaceServer {
  readonly ref: string
  readonly told: Omit<RelayTracker, 'problem'>
  check(signal: AbortSignal): Promise<SpaceProblem | null>
  request(order: GitOrder, body: Uint8Array | Blob | null, signal: AbortSignal): Promise<GitAnswer>
  /** For `check` at the console: whether the account may make pages in the space. Nothing is made. */
  writes(signal: AbortSignal): Promise<boolean>
}

const CONTENT = '/rest/api/content'
/** How long it is known that a page is in the space: one that is moved out of it is not changed any more soon after. */
const FRESH_MS = 60_000
const KNOWN_MAX = 5_000

/** `sources`: those of the file that read the same space. */
export function spaceServer(config: PublishConfig, sources: readonly string[], network: Network, now: () => number = Date.now): SpaceServer {
  const { ref, name, space } = config
  const { send, jsonOf, passedOn, said } = restOf(config.address, { writes: config.token }, 'nocheck', network)
  const spacePath = `/rest/api/space/${encodeURIComponent(space)}?expand=homepage`
  const isOurs = (key: string | null) => key?.toLowerCase() === space.toLowerCase()
  /** Until when a page is known to be in the space, by its number. */
  const inSpace = new Map<string, number>()

  /** What is answered instead when the page is not in the space; null: it is. */
  async function notOurs(page: string, signal: AbortSignal): Promise<GitAnswer | null> {
    if ((inSpace.get(page) ?? 0) > now()) return null
    const res = await send(`${CONTENT}/${page}?expand=space`, 'writes', signal)
    if (res.status !== 200) return passedOn(res)
    const found = obj(jsonOf(res))
    if (found.type !== 'page' || !isOurs(text(obj(found.space).key))) return said({ statusCode: 404 }, 404)
    if (inSpace.size >= KNOWN_MAX) inSpace.clear()
    inSpace.set(page, now() + FRESH_MS)
    return null
  }

  async function request(order: GitOrder, given: Uint8Array | Blob | null, signal: AbortSignal): Promise<GitAnswer> {
    const sent = given instanceof Blob ? await given.bytes() : given
    const asked = readConfluenceRequest(order.method, order.path, sent)
    if (!asked) throw new GitFailure('request_not_allowed')
    const { about, method, path, parent } = asked
    if (about === 'me') {
      const res = await send(path, 'writes', signal)
      return res.status === 200 ? said({ type: obj(jsonOf(res)).type }) : passedOn(res)
    }
    if ('space' in about && !isOurs(about.space)) throw new GitFailure('space_not_listed')
    for (const page of ['page' in about ? about.page : null, parent]) {
      const answer = page === null ? null : await notOurs(page, signal)
      if (answer) return answer
    }
    if ('space' in about && method === 'GET' && !path.startsWith(CONTENT)) {
      const res = await send(path, 'writes', signal)
      if (res.status !== 200) return passedOn(res)
      const { id, key, name: title, homepage, _links } = obj(jsonOf(res))
      return said({ id, key, name: title, homepage: { id: obj(homepage).id }, _links: { webui: obj(_links).webui } })
    }
    const picture = asked.picture ? await pictureOf(order.headers['content-type'] ?? '', sent!) : null
    if (asked.picture && !picture) throw new GitFailure('request_not_allowed')
    return passedOn(await send(path, 'writes', signal, { method, body: asked.body, ...picture, timeoutMs: FIRST_BYTE_MS, stream: true }))
  }

  return {
    ref,
    told: { ref, kind: 'confluence', name, address: config.address.replace(/\/+$/, ''), space, ...(sources.length > 0 ? { sources: [...sources] } : {}) },
    async check(signal) {
      try {
        // one that lets anybody read says who asks, and answers all the same
        const me = await send('/rest/api/user/current', 'writes', signal)
        if (me.status === 403) return 'credential_refused'
        if (me.status === 429 || me.status >= 500) return 'unreachable'
        const who = me.status === 200 ? text(obj(jsonOf(me)).type) : null
        if (who === null) return 'not_confluence'
        if (who === 'anonymous') return 'credential_refused'
        const there = await send(spacePath, 'writes', signal)
        return there.status === 200 ? null : there.status === 429 || there.status >= 500 ? 'unreachable' : 'places_closed'
      } catch (err) {
        const word = failureOf(err)?.word
        return word === 'wrong_answer' ? 'not_confluence' : word === 'address_unknown' || word === 'credential_refused' || word === 'host_not_listed' ? word : 'unreachable'
      }
    },
    request,
    async writes(signal) {
      // a page without a title is never made: 400 of an account that may make pages, and 403 of any other
      return (await send(CONTENT, 'writes', signal, { method: 'POST', body: JSON.stringify({ type: 'page', space: { key: space } }) })).status === 400
    },
  }
}

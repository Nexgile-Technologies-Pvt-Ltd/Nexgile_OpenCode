/**
 * What the Runtime asks Browserbase for (APP-4, #2149): a browser of the customer's account, the line to it, the files that came to it, and its end.
 *
 * Read on 31 December 2026: https://docs.browserbase.com/reference/api/create-a-session.md, https://docs.browserbase.com/platform/browser/files/downloads.md,
 * https://docs.browserbase.com/reference/api/list-downloads.md, https://docs.browserbase.com/platform/browser/core-features/session-metadata.md and
 * https://docs.browserbase.com/platform/browser/core-features/allowed-domains.md. Theirs holds only what a window opens, so the wall is ours (`wall.ts`).
 */
import type { Fetch } from '../../http/index.ts'
import { askPlace, isObject, notAsDescribed, type PlaceAnswer, PlaceProblem, placeProblemOf, type PlaceRequest } from '../ask.ts'
import type { BrowserRegion } from '../settings.ts'

const TITLE = 'Browserbase'
const MAKE_MS = 60_000
const FILE_MS = 60_000
/** The shortest and the longest time that they give a browser. */
export const BROWSER_SECONDS = { least: 60, most: 21_600 } as const

export interface BrowserbaseOptions {
  fetch: Fetch
  /** `https://api.browserbase.com`. */
  address: string
  key(): Promise<string>
}

export interface RemoteBrowser {
  id: string
  /** Whoever has it has the browser. It is said to nobody and stands in no log. */
  line: string
}
export interface CameFile {
  id: string
  name: string
  bytes: number
}

export class BrowserbaseApi {
  constructor(private readonly options: BrowserbaseOptions) {}

  private async ask({ url, ...request }: PlaceRequest, signal?: AbortSignal): Promise<PlaceAnswer> {
    const { fetch, address, key } = this.options
    return askPlace(fetch, TITLE, { ...request, url: `${address}${url}`, headers: { 'x-bb-api-key': await key(), ...request.headers } }, signal)
  }

  /** Whether it takes the key. Rejects with `PlaceProblem`. */
  async check(signal?: AbortSignal): Promise<void> {
    const answer = await this.ask({ method: 'GET', url: '/v1/sessions?status=PENDING' }, signal)
    if (answer.status !== 200) throw problemOf(answer)
    if (!Array.isArray(answer.json)) throw notAsDescribed(TITLE)
  }

  /** A new browser, for so many seconds at the most. It ends sooner when its line is closed. `mine` names it in the account, so that it is found again when its answer was lost. */
  async make({ seconds, mine, region, project, sites }: { seconds: number; mine: string; region: BrowserRegion; project?: string; /** Null: every one. */ sites: readonly string[] | null }): Promise<RemoteBrowser> {
    const body = {
      ...(project !== undefined && { projectId: project }),
      timeout: Math.min(BROWSER_SECONDS.most, Math.max(BROWSER_SECONDS.least, Math.ceil(seconds))),
      region,
      browserSettings: {
        // what is seen and typed there is in the record here, and nowhere else
        recordSession: false, logSession: false,
        // a question whether somebody is a person is for a person
        solveCaptchas: false,
        ignoreCertificateErrors: false,
        ...(sites !== null && { allowedDomains: [...new Set(sites.map((site) => site.replace(/^\*\./, '')))] }),
      },
      userMetadata: { nexgile: mine },
    }
    // who asked may go away in the middle of it. It is made all the same, and only its answer says which one has to be ended
    const answer = await this.ask({ method: 'POST', url: '/v1/sessions', body, waitMs: MAKE_MS })
    if (answer.status !== 201 && answer.status !== 200) throw problemOf(answer, seconds)
    const { id, connectUrl } = isObject(answer.json) ? answer.json : {}
    if (typeof id !== 'string' || typeof connectUrl !== 'string' || !/^wss?:\/\//.test(connectUrl)) throw notAsDescribed(TITLE)
    return { id, line: connectUrl }
  }

  /** One that has ended, or is not there, needs no end. */
  async end(id: string): Promise<void> {
    const answer = await this.ask({ method: 'POST', url: `/v1/sessions/${encodeURIComponent(id)}`, body: { status: 'REQUEST_RELEASE' } })
    if (answer.status >= 300 && answer.status !== 404 && answer.status !== 409 && answer.status !== 410) throw problemOf(answer)
  }

  /** The browsers that were asked for under this name and have not ended. */
  async find(mine: string): Promise<string[]> {
    const lists = await Promise.all(['PENDING', 'RUNNING'].map(async (status) => {
      const answer = await this.ask({ method: 'GET', url: `/v1/sessions?${new URLSearchParams({ status, q: `user_metadata['nexgile']:'${mine}'` })}` })
      if (answer.status !== 200) throw problemOf(answer)
      if (!Array.isArray(answer.json)) throw notAsDescribed(TITLE)
      return answer.json.flatMap((one) => (isObject(one) && typeof one.id === 'string' ? [one.id] : []))
    }))
    return [...new Set(lists.flat())]
  }

  /** The files that came to this browser, the newest first. */
  async files(id: string): Promise<CameFile[]> {
    const answer = await this.ask({ method: 'GET', url: `/v1/downloads?${new URLSearchParams({ sessionId: id, limit: '100' })}` })
    if (answer.status !== 200) throw problemOf(answer)
    const all = isObject(answer.json) ? answer.json.downloads : null
    if (!Array.isArray(all)) throw notAsDescribed(TITLE)
    return all
      .flatMap((one) => (isObject(one) && typeof one.id === 'string' && typeof one.filename === 'string' && typeof one.size === 'number' ? [{ id: one.id, name: one.filename, bytes: one.size, at: typeof one.createdAt === 'string' ? Date.parse(one.createdAt) : 0 }] : []))
      .sort((a, b) => b.at - a.at)
      .map(({ at: _at, ...file }) => file)
  }

  /** What stands in one of them. More than `most` bytes are not read. */
  async file(id: string, most: number): Promise<Uint8Array> {
    const { fetch, address, key } = this.options
    const signal = AbortSignal.timeout(FILE_MS)
    const answer = await fetch(`${address}/v1/downloads/${encodeURIComponent(id)}`, { redirect: 'error', signal, headers: { 'x-bb-api-key': await key(), accept: 'application/octet-stream' } }).catch(() => null)
    if (answer?.status !== 200 || !answer.body) throw answer ? problemOf({ status: answer.status, json: null }) : new PlaceProblem('away', `${TITLE} did not give the file.`)
    const pieces: Uint8Array[] = []
    let size = 0
    for await (const piece of answer.body as unknown as AsyncIterable<Uint8Array>) {
      pieces.push(piece)
      if ((size += piece.byteLength) > most) throw new PlaceProblem('refused', 'The file is larger than it was said to be.')
    }
    return new Uint8Array(Buffer.concat(pieces))
  }

  /** It is here now, so it need not lie there any longer. */
  async forget(id: string): Promise<void> {
    const answer = await this.ask({ method: 'DELETE', url: `/v1/downloads/${encodeURIComponent(id)}` })
    if (answer.status >= 300 && answer.status !== 404) throw problemOf(answer)
  }
}

/** What a refusal means there. Its sentences are not said on: they could hold anything. */
function problemOf({ status, json }: Pick<PlaceAnswer, 'status' | 'json'>, seconds?: number): PlaceProblem {
  const said = isObject(json) && typeof json.message === 'string' ? json.message : ''
  if (status === 400 && seconds !== undefined && /timeout|duration/i.test(said)) return new PlaceProblem('refused', `${TITLE} keeps no browser of this account for ${Math.ceil(seconds / 60)} minutes (400). Take another plan there, or give the step less time.`, status)
  if (status === 400 && seconds !== undefined && /project/i.test(said)) return new PlaceProblem('refused', `${TITLE} has no such project for this key (400).`, status)
  return placeProblemOf(TITLE, status)
}

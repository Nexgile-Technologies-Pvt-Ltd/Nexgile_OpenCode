/**
 * Opens pages of a website in the browser of a sealed box, for texts that are there only after their scripts have run (KNW-3, #2157). The box has no line to
 * anywhere: whatever a page asks for is fetched here, through the same `Site` as every page of the source, so its robots.txt, its pace and its sign-in hold
 * for each script and each piece of data too. What comes back is read as every other page is (`page.ts`).
 */
import { type PageReaders, type PageSeen, type PartGiven, type PartWanted, READER_LANES, type ReaderAnswer } from '../contracts/index.ts'
import { Taken } from './ending.ts'
import { type Got, type Site, type SitePart, type SiteWhy, USER_AGENT } from './site.ts'

/** What a page may take from its site, with its scripts. */
const MOST_BYTES = 60 * 1024 * 1024
const NEXT_MS = 20_000
/** A browser that is as old as this gets no new page. Then its last ones still come to their end. */
const LAST_PAGES_MS = 250_000
/** Without an ask for so long the service ends the browser: the Runtime that has opened it is gone. */
const KEEP_SECONDS = 90
/** The browsers in which sources can open pages. */
export interface BrowsersForPages {
  readers: PageReaders
  /** Why there is none for this area. Null: there is one. */
  missing(areaId: string): Promise<WhyNoBrowser | null>
}
/**
 * - `no_service`: the installation runs no sealed boxes
 * - `switched_off`: the area has the part `sealed_box` switched off
 * - `no_readers`: the service of the boxes runs none of these browsers
 * - `away`: the service does not answer now
 */
export type WhyNoBrowser = 'no_service' | 'switched_off' | 'no_readers' | 'away'

export interface InBrowserParts {
  readers: PageReaders
  /** What the pages are told that their reader speaks. */
  language: string | null
}
export interface InBrowserRules {
  waitsFor: string | null
  /** Pages that the source may take: a list without an end is not followed for longer. */
  most: number
}
type Document = Pick<Extract<Got, { bytes: Uint8Array }>, 'bytes' | 'type' | 'charset' | 'headers'>

/** What the browser has seen, or why it is no page. */
export type Opened =
  | {
      kind: 'read'
      html: string
      address: string
      tookMs: number
      words: number
      isWhole: boolean
      asksToSignIn: boolean
      picture: string | null
      /** Something that the page needs did not come. With few words, that is the reason, and what it shows is no text to keep. */
      lacks: Lack | null
      /** Hosts from which the page wanted something and which nobody has named. */
      refused: string[]
    }
  | { kind: 'moved'; to: string }
  /** `how` as in `Got`. */
  | { kind: 'no'; how: Lack['how'] | 'other' | 'busy'; why: SiteWhy | 'missing' | 'heavy' | 'page_broke'; status: number | null; waitMs?: number | null; refused: string[] }
export interface Lack {
  how: 'closed' | 'broken' | 'gone'
  why: SiteWhy
  status: number | null
}

/** There is no browser now. `isBusy`: they are all at work, so it can be asked for again. */
export class NoBrowser extends Error {
  constructor(message: string, readonly isBusy: boolean) {
    super(message)
  }
}

interface Reader {
  id: string
  endsAt: number
  pages: number
  isOld: boolean
}

export class InBrowser {
  private current: Promise<Reader> | null = null
  private readonly all = new Set<Reader>()
  /** Asked for, and nobody has heard yet that it is there. It begins also when whoever waited for it was stopped. */
  private readonly coming = new Set<string>()
  private going = 0
  private readonly line: Array<() => void> = []
  private count = 0

  /** `name`: of the reading, for whoever looks at the service. */
  constructor(private readonly parts: InBrowserParts, private readonly site: Pick<Site, 'part' | 'pauseOf'>, private readonly rules: InBrowserRules, private readonly name: string) {}

  /** Rejects with `NoBrowser` when there is none, and when the signal ends it. */
  async open(address: string, document: Document, signal: AbortSignal, { withPicture = false }: { withPicture?: boolean } = {}): Promise<Opened> {
    if (this.going >= READER_LANES) await new Promise<void>((go) => this.line.push(go))
    else this.going++
    try {
      signal.throwIfAborted()
      const first = await this.once(address, document, signal, withPicture)
      // another page may have taken the browser with it
      return first ?? (await this.once(address, document, signal, withPicture)) ?? broke([])
    } finally {
      const next = this.line.shift()
      if (next) next()
      else this.going--
    }
  }

  async close(): Promise<void> {
    this.current = null
    await Promise.all([...this.coming, ...[...this.all].map(({ id }) => id)].map((id) => this.parts.readers.close(id)))
    this.coming.clear()
    this.all.clear()
  }

  private async reader(signal: AbortSignal): Promise<Reader> {
    const known = await this.current?.catch(() => null)
    if (known && !known.isOld && performance.now() < known.endsAt) return known
    if (known) this.leave(known)
    // two pages at the same moment take the same one
    if (this.current && (await this.current.catch(() => null)) !== known) return this.reader(signal)
    const id = `${this.name}/${crypto.randomUUID()}`
    this.coming.add(id)
    const opening = this.parts.readers.open({ id, language: this.parts.language, agent: USER_AGENT, keepSeconds: KEEP_SECONDS }, signal).then((opened) => {
      this.coming.delete(id)
      if (opened.kind === 'refused') throw new NoBrowser(opened.message, opened.code === 'busy')
      const reader = { id, endsAt: performance.now() + opened.seconds * 1000 - Math.min(LAST_PAGES_MS, opened.seconds * 500), pages: 0, isOld: false }
      this.all.add(reader)
      return reader
    })
    this.current = opening
    opening.catch(() => {
      if (this.current === opening) this.current = null
    })
    return opening
  }

  private leave(reader: Reader): void {
    reader.isOld = true
    if (reader.pages > 0) return
    this.all.delete(reader)
    void this.parts.readers.close(reader.id)
  }

  /** Null: the browser is gone, and nobody knows whether this page has done it. */
  private async once(address: string, document: Document, signal: AbortSignal, withPicture: boolean): Promise<Opened | null> {
    const reader = await this.reader(signal)
    const page = String(++this.count)
    const ask = (what: Parameters<PageReaders['ask']>[2]): Promise<ReaderAnswer> => this.parts.readers.ask(reader.id, page, what, signal)
    const over = new AbortController()
    const fetching = AbortSignal.any([signal, over.signal])
    const parts: Array<{ wanted: PartWanted; part: SitePart }> = []
    let bytes = document.bytes.length
    const busy = Promise.withResolvers<{ kind: 'busy'; waitMs: number | null } | { kind: 'stopped' }>()
    const fetchOne = async (wanted: PartWanted): Promise<void> => {
      let part: SitePart = NOTHING
      try {
        if (bytes < MOST_BYTES) part = await this.site.part(wanted, fetching)
      } catch (err) {
        // the page is over, or the program is
        if (fetching.aborted) return
        // without the part, the page would say less than it does
        if (err instanceof Taken) return busy.resolve({ kind: 'stopped' })
      }
      bytes += part.given.bytes.length * 0.75
      parts.push({ wanted, part })
      if (part.waitMs !== undefined) return busy.resolve({ kind: 'busy', waitMs: part.waitMs })
      const given: PartGiven = { ...part.given, number: wanted.number }
      await ask({ do: 'give', parts: [given] }).catch(() => {})
    }
    reader.pages++
    try {
      const { rules: { waitsFor, most } } = this
      let answer: ReaderAnswer | Awaited<typeof busy.promise> = await ask({ do: 'begin', address, waitsFor, most, withPicture, pauseMs: this.site.pauseOf(address), document: { status: 200, headers: { ...document.headers, 'content-type': `${document.type}${document.charset === null ? '' : `; charset=${document.charset}`}` }, bytes: Buffer.from(document.bytes).toString('base64') } })
      for (;;) {
        if (answer.kind === 'stopped') throw new Taken()
        if (answer.kind === 'busy') return { kind: 'no', how: 'busy', why: 'busy', status: 429, waitMs: answer.waitMs, refused: [] }
        if (answer.kind !== 'said') {
          reader.isOld = true
          if (answer.kind === 'away') throw new NoBrowser(answer.why, false)
          return null
        }
        for (const wanted of answer.wants) void fetchOne(wanted)
        if (answer.end) return openedOf(answer.end, parts)
        answer = await Promise.race([ask({ do: 'next', ms: NEXT_MS }), busy.promise])
      }
    } finally {
      over.abort()
      void this.parts.readers.ask(reader.id, page, { do: 'end' }).catch(() => {})
      reader.pages--
      if (reader.isOld) this.leave(reader)
    }
  }
}

const NOTHING: SitePart = { given: { status: null, headers: {}, bytes: '' }, why: 'too_large', host: '' }
const broke = (refused: string[]): Opened => ({ kind: 'no', how: 'other', why: 'page_broke', status: 200, refused })

type Asked = ReadonlyArray<{ wanted: PartWanted; part: SitePart }>

function openedOf(end: PageSeen, parts: Asked): Opened {
  const refused = [...new Set(parts.filter(({ part, wanted }) => part.why === 'other_site' && !['picture', 'font'].includes(wanted.kind)).map(({ part }) => part.host))].filter((host) => host !== '').slice(0, 50)
  if (end.how === 'moved') return { kind: 'moved', to: end.to }
  if (end.how === 'broken') return broke(refused)
  const lacks = lackOf(parts)
  if (end.how === 'read') {
    const { how: _how, ...seen } = end
    return { kind: 'read', ...seen, lacks, refused }
  }
  return end.how === 'missing' && lacks ? { kind: 'no', ...lacks, refused } : { kind: 'no', how: 'other', why: end.how, status: 200, refused }
}

/** What did not come of what a page makes its text with. */
function lackOf(parts: Asked): Lack | null {
  const needed = parts.filter(({ wanted: { kind } }) => ['script', 'data', 'frame', 'page'].includes(kind)).map(({ part }) => part)
  const answered = (is: (status: number) => boolean) => needed.find(({ given: { status } }) => status !== null && is(status))?.given.status
  const signIn = answered((status) => status === 401)
  if (signIn) return { how: 'closed', why: 'sign_in', status: signIn }
  const error = answered((status) => status >= 500)
  if (error) return { how: 'broken', why: 'status', status: error }
  const lost = needed.find(({ why }) => why !== null && LOST.has(why))
  if (lost) return { how: 'broken', why: lost.why as SiteWhy, status: null }
  const forbidden = answered((status) => status === 403)
  if (forbidden) return { how: 'closed', why: 'forbidden', status: forbidden }
  const closed = needed.find(({ why }) => why === 'robots' || why === 'ai_input')
  if (closed) return { how: 'closed', why: closed.why as SiteWhy, status: null }
  const nowhere = answered((status) => status === 404 || status === 410)
  return nowhere ? { how: 'gone', why: 'not_found', status: nowhere } : null
}

/**
 * Why what a page shows without a part of it is no text to keep. Null: it is one. A program answers 200 for every address, and says in a few words of its own that
 * the page is not there, that somebody has to sign in, or that something went wrong.
 */
export function leftOut(lack: Lack, text: string): Lack | null {
  const count = text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0
  if (count === 0) return lack
  if (count >= 60) return null
  if (SAYS[lack.how].test(text) || (lack.how !== 'gone' && count < 20)) return lack
  // "Something went wrong" says nothing about whether it is there: the text of before stays, and somebody asks again
  return lack.how === 'gone' && count < 20 && SAYS.broken.test(text) ? { how: 'broken', why: 'status', status: lack.status } : null
}
const SAYS: Record<Lack['how'], RegExp> = {
  gone: /(?<!\p{L})(?:404|not found|no longer|does(?: not|n['’]t) exist|could(?: not|n['’]t) find|nicht (?:gefunden|mehr|vorhanden)|existiert nicht|introuvable|n['’]existe pas|no (?:encontrad\p{L}|existe)|non trovat\p{L}|niet gevonden|nie znaleziono)/iu,
  broken: /(?<!\p{L})(?:error|went wrong|try (?:it )?again|not available|unavailable|failed|fehler\p{L}*|schief|erneut|später|nicht (?:geladen|verfügbar)|erreur|réessayer|inténtalo|errore|riprova|fout|błąd)/iu,
  closed: /(?<!\p{L})(?:sign ?in|log ?in|password|access|forbidden|allowed|permission|anmeld\p{L}*|einloggen|passwort|berechtigung|zugriff|connecter|connexion|iniciar|acced\p{L}|accès|inloggen|zaloguj)/iu,
}
const LOST: ReadonlySet<string> = new Set(['timeout', 'connection', 'certificate', 'proxy', 'host_refused', 'no_host', 'host_inside', 'host_never', 'robots_away', 'status', 'loop'])

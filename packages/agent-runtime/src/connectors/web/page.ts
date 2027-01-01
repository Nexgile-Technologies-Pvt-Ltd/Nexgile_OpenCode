/** One page as a source: its text in parts, each with its address and the heading below which it stands. */
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { SYSTEM_AWAY, TOO_MANY_CALLS, type ToolCall, type ToolOutcome } from '../../contracts/index.ts'
import { convertPlain, cut, type DocumentReader, FORM_BY_TYPE, readAny, type ReadFile, WHY_UNREADABLE } from '../../documents/index.ts'
import type { Fetch, LookUp, Reach } from '../../http/index.ts'
import { type FetchedPage, fetchPage, PAGE_WITHIN_MS, PageFailure, type PageRefusal, readWebPage, textOfPage } from '../../web-pages/index.ts'
import { paused } from '../deadline.ts'
import { CallFailure } from '../failure.ts'
import { answerOf, answerWith, foundOf, type ReadDocument } from '../found-documents.ts'
import { Gate } from '../http/gate.ts'
import { fitted } from '../output.ts'
import { UNKNOWN } from './search.ts'
import type { AllowedSites } from './sites.ts'

/** So many pages of one site are fetched at the same time, by everybody here. */
const AT_ONCE = 4
/** From so many sites on, those that nobody asks any more are forgotten. */
const MOST_SITES = 500
/** A page that broke this soon is asked for once more. */
const SOON_MS = 5_000
const PAUSE_MS = 500

const CODES: Readonly<Record<PageRefusal, string>> = {
  no_address: 'bad_input', not_allowed: 'site_not_allowed', inside: 'site_not_allowed', not_encrypted: 'site_not_allowed', unknown: 'not_found', moved_too_often: 'redirected',
  not_found: 'not_found', needs_sign_in: 'sign_in_not_possible', not_given: 'not_given', busy: TOO_MANY_CALLS, away: SYSTEM_AWAY, other_kind: 'other_kind',
}

/** What a page that was not given means for the call. */
export function callFailureOf({ code, message, waitSeconds }: PageFailure): CallFailure {
  const mayPass = code === 'busy' || code === 'away'
  return new CallFailure(code === 'away' ? 'not_known' : 'refused', CODES[code], message, mayPass, waitSeconds === null ? null : waitSeconds * 1000)
}

export interface PageParts {
  /** How the pages of a connection are reached. */
  wayFor(areaId: string, connection: string): { fetch: Fetch; lookUp?: LookUp }
  reach: Pick<Reach, 'isOpen' | 'isOverProxy'>
  reader: DocumentReader
}
interface PageAsked {
  address: string
  /** What of the page is wanted. Null: the page from its beginning. */
  about: string | null
  limit: number
  allowed: AllowedSites
  inside: readonly string[]
  schema: DataSchema | null
  everyKind: boolean
  of: Pick<ToolCall, 'areaId' | 'connection'>
  at: Date
  system: string
}

/** Opens pages, and leaves a site alone that asks for it. */
export class Pages {
  private readonly gates = new Map<string, Gate>()

  constructor(private readonly parts: PageParts) {}

  async read(asked: PageAsked, signal: AbortSignal, mayWaitMs: number): Promise<ToolOutcome> {
    const page = await this.fetched(asked, signal, mayWaitMs)
    const document = await this.document(page, asked, signal)
    const { about, limit, schema, at, system } = asked
    const read = document.parts
    const found = about === null
      ? answerWith(read.slice(0, limit).map(({ place, text }) => ({ of: document, alsoIn: [], place, text })), read.length > limit, schema)
      : await answerOf(about, [document], limit, schema, { signal })
    return {
      kind: 'done', output: fitted(schema, withoutUnknown(found.output, schema), system), at: at.toISOString(), version: null, more: found.more, documents: [foundOf(document, null, [], found)],
      notes: [...found.notes, ...(read.length === 0 ? [...document.notes, 'There is no text on this page.'] : [])],
    }
  }

  private async fetched({ address, allowed, inside, of: { areaId, connection } }: PageAsked, signal: AbortSignal, mayWaitMs: number): Promise<FetchedPage> {
    const { reach, wayFor } = this.parts
    const { fetch, lookUp } = wayFor(areaId, connection)
    const host = URL.parse(address)?.hostname ?? ''
    const key = JSON.stringify([areaId, connection, host])
    let gate = this.gates.get(key)
    if (!gate) {
      // an agent that looks things up in the web comes to new sites all the time, for as long as this program runs
      if (this.gates.size >= MOST_SITES) for (const [old, one] of this.gates) if (one.isAtRest) this.gates.delete(old)
      this.gates.set(key, (gate = new Gate(`the site "${host}"`)))
    }
    const leave = await gate.enter({ atOnce: AT_ONCE, perSecond: null }, signal, mayWaitMs)
    const begun = performance.now()
    try {
      for (let isLast = false; ; isLast = true) {
        try {
          return await fetchPage(address, { fetch, reach: { hosts: inside, ...reach }, isAllowed: allowed.has, ...(lookUp && { ask: lookUp }), withinMs: PAGE_WITHIN_MS }, signal)
        } catch (error) {
          if (!(error instanceof PageFailure)) throw error
          if (error.code === 'away' && !isLast && performance.now() - begun < SOON_MS) {
            await paused(PAUSE_MS, signal)
            continue
          }
          const failure = callFailureOf(error)
          if (error.code === 'busy') gate.pause(failure.waitMs ?? PAUSE_MS, failure.code)
          throw failure
        }
      }
    } finally {
      leave()
    }
  }

  private async document(page: FetchedPage, { everyKind }: PageAsked, signal: AbortSignal): Promise<ReadDocument> {
    const { address, type, bytes, isCut } = page
    const cutNote = isCut ? ['The page is very long or did not end, so only its beginning was read.'] : []
    const about = { page: address, address, version: UNKNOWN }
    if (/^(?:text\/html|application\/xhtml\+xml)$/.test(type)) {
      const { title, changedAt, text, needsBrowser } = readWebPage(textOfPage(page), address)
      const read = cut(text)
      return { ...about, title: title ?? address, changedAt, ...partsOf(read), notes: [...notesOf(read), ...cutNote, ...(needsBrowser ? ['This page writes its text with a program, so little of it is here. A browser shows it.'] : [])] }
    }
    const name = decodeURIComponent(new URL(address).pathname.split('/').at(-1)!.replace(/%(?![0-9a-f]{2})/gi, '%25')) || 'page'
    const isText = !(type in FORM_BY_TYPE) && /^text\/|[/+](?:json|xml|yaml)$/.test(type)
    if (isCut && !isText && !/^text\//.test(type)) throw new CallFailure('refused', 'too_large', 'The file at this address is too large to be read.')
    const read: ReadFile = isText ? cut(convertPlain(bytes, 'text')) : await readAny(this.parts.reader, { name, type, bytes }, everyKind, signal)
    if (read.kind === 'unreadable') throw new CallFailure('refused', 'other_kind', `What is at this address was not read. ${WHY_UNREADABLE[read.why]}`)
    return { ...about, title: name, changedAt: null, parts: read.parts, notes: [...read.notes, ...cutNote] }
  }
}

const partsOf = (read: ReadFile): Pick<ReadDocument, 'parts'> => ({ parts: read.kind === 'text' ? read.parts : [] })
const notesOf = (read: ReadFile): string[] => (read.kind === 'text' ? read.notes : [])

/** Most pages do not say when they were changed. Where the package takes no "null" there, the field is left out. */
function withoutUnknown(output: ToolOutcomeOutput, schema: DataSchema | null): ToolOutcomeOutput {
  const field = schema?.type === 'array' && schema.items.type === 'object' && Object.hasOwn(schema.items.properties, 'changed_at') ? schema.items.properties.changed_at : undefined
  if (!Array.isArray(output) || field?.nullable) return output
  return output.map((one) => {
    if (typeof one !== 'object' || one === null || Array.isArray(one) || one.changed_at !== null) return one
    const { changed_at: _, ...rest } = one
    return rest
  })
}
type ToolOutcomeOutput = Extract<ToolOutcome, { kind: 'done' }>['output']

/**
 * One change of a document, while people write in it.
 *
 * The document is read, the places are worked out by the marks that the agent has given, and all requests of the change go out as one, which Google does
 * whole or not at all. They name the state from which they were made. When somebody was faster, Google refuses them, and everything begins anew with the
 * document as it is now. At the third time they name that state as the one to go out from, and Google itself moves the places with what was typed since:
 * https://developers.google.com/workspace/docs/api/how-tos/best-practices#establish-state-consistency
 *
 * Docs takes no key against repeats. So each change leaves a named range behind that nobody sees, and whoever comes back after a lost answer finds it.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput, NotAllowed, NotDone } from '../../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../../json.ts'
import { type Asks, jsonIn, refusalIn, sent, valuesFor } from '../../asking.ts'
import { isText } from '../../common.ts'
import type { FunctionParts } from '../../index.ts'
import type { AskedAnswer } from '../../index.ts'
import { type Doc, docOf, isOurMark, MARK, type Part, type Tab, wordsOf } from './model.ts'
import { Marks, type Spot } from './marks.ts'

/** `https://docs.google.com/document/d/1AbC…/edit` or the number alone. */
export function documentIn({ document }: JsonObject): string {
  const given = isText(document) ? document.trim() : ''
  const id = /\/document\/(?:u\/\d+\/)?d\/([\w-]+)/.exec(given)?.[1] ?? given
  if (!/^[\w-]{5,200}$/.test(id)) throw new BadInput('"document" is the number of a document, or its address: https://docs.google.com/document/d/…')
  return id
}
export const linkTo = (id: string): string => `https://docs.google.com/document/d/${id}/edit`

const FIELDS = 'documentId,title,revisionId,tabs'
/** 300 pages with many looks are some millions of letters over there. */
const MOST = 50 * 1024 * 1024
/** `beside`: with the comments and proposals of people. */
export async function readDocument(parts: Asks, id: string, beside = false): Promise<Doc> {
  const { places, values } = valuesFor({ includeTabsContent: true, fields: beside ? `${FIELDS},comments,suggestions` : FIELDS, ...(beside && { commentsViewMode: 'COMMENTS_VIEW_MODE_DEFAULT_FOR_CURRENT_ACCESS' }) })
  const answer = await parts.ask({ method: 'GET', at: 'docs', path: '/documents/{document}', query: places }, { ...values, document: id }, { asFile: MOST, takes: [400] })
  if (answer.status === 400) throw new BadInput('This is no document of Google Docs, or one that Google cannot open as such. A Word file in Drive has to be opened with Google Docs and saved as one first.')
  return docOf(jsonIn(answer))
}

export interface Moved { from: string; to: string }
/** The document as it stands now, and what the input says about it. */
export class Seen {
  readonly marks: Marks
  readonly moved: Moved[] = []
  constructor(readonly doc: Doc, private readonly input: JsonObject) {
    this.marks = new Marks(doc)
  }
  find(mark: Json | undefined): Spot {
    return this.marks.find(mark, { ...(input(this.input, 'state') !== undefined && { state: this.input.state! }), moved: (from, to) => void (this.moved.some((one) => one.from === from) || this.moved.push({ from, to })) })
  }
  /** The tab that the input names by its number or its title. Without one, the first. */
  tab(value: Json | undefined): Tab {
    if (!isText(value)) return this.doc.tabs[0]!
    const wanted = value.trim()
    const byTitle = this.doc.tabs.filter(({ title }) => title.trim().toLowerCase() === wanted.toLowerCase())
    const tab = this.doc.tabs.find(({ id }) => id === wanted) ?? (byTitle.length === 1 ? byTitle[0] : undefined)
    if (!tab) throw new BadInput(byTitle.length > 1 ? `Several tabs of the document have the name "${wanted}". Say the number of the tab.` : `The document has no tab "${startOf(wanted, 100)}". It has ${this.doc.tabs.map(({ title }) => `"${title}"`).join(', ')}.`)
    return tab
  }
}
const input = (all: JsonObject, name: string): Json | undefined => all[name] ?? undefined

export interface Plan {
  /** In their order. Empty: everything is so already. */
  requests: Json[]
  /** What the action answers, beside what every change does. The marks in it are those after the change. */
  output: JsonObject
  /** The first requests make a part with a number that only Google knows, and these fill it. */
  then?: { made: 'header' | 'footer' | 'note'; requests(id: string): Json[] }
}

/** As long as this, somebody could come back after a lost answer. */
const STAYS_MS = 2 * 24 * 3600 * 1000
const TIMES = 3
const IS_ONLY_TO_READ = 'This account may only read this document, or comment on it. Whoever owns it can share it with the account as an editor.'

export async function changeDocument(parts: FunctionParts, plan: (seen: Seen) => Plan | Promise<Plan>): Promise<JsonObject> {
  const { known, run, now, turn, wait, writeDown } = parts
  const id = documentIn(parts.input)
  await turn(`document/${id}`)
  for (let time = 1; ; time++) {
    const doc = await readDocument(parts, id)
    if (known !== null && isObject(known.output) && marksIn(doc).some(({ name }) => name.endsWith(` ${run.uuid}`))) {
      // the try before was heard
      const { then } = known
      const filled = isObject(then) ? await fillMade(parts, id, doc, then) : null
      return { document: id, state: isObject(filled?.writeControl) ? (filled.writeControl.requiredRevisionId ?? null) : doc.revision, ...known.output }
    }
    if (doc.revision === null) throw new NotAllowed(IS_ONLY_TO_READ)
    const seen = new Seen(doc, parts.input)
    const { requests, output, then } = await plan(seen)
    const moves: JsonObject = seen.moved.length === 0 ? {} : { moved: seen.moved as unknown as Json, ...(await lastChange(parts, id)) }
    const said = { ...output, ...moves }
    if (requests.length === 0) return { document: id, state: doc.revision, ...said }
    const next = then && { made: then.made, had: madeIn(doc, then.made).map(({ id: one }) => one), requests: then.requests(NOT_MADE_YET) }
    await writeDown({ output: said, ...(next && { then: next }) }, 'before')

    const body = doc.tabs[0]!
    const old = marksIn(doc).filter(({ name }) => !(Number.parseInt(name.split(' ')[1] ?? '', 36) > now().getTime() - STAYS_MS))
    const answer = await sent(parts, 'POST', '/documents/{document}:batchUpdate', {
      at: 'docs', values: { document: id },
      body: {
        requests: [
          { createNamedRange: { name: `${MARK} ${now().getTime().toString(36)} ${run.uuid}`, range: { tabId: body.id, startIndex: 1, endIndex: Math.max(2, body.body.end - 1) } } },
          ...old.map(({ id: one }): Json => ({ deleteNamedRange: { namedRangeId: one } })), ...requests,
        ],
        writeControl: time < TIMES ? { requiredRevisionId: doc.revision } : { targetRevisionId: doc.revision },
      },
      how: { takes: [400] },
    })
    if (answer.status !== 400) {
      const reply = answer.value as JsonObject | undefined
      let last = reply
      if (next) {
        const made = madeBy(reply, then!.made)
        last = (await fillMade(parts, id, made === null ? await readDocument(parts, id) : null, next, made)) ?? reply
      }
      if (seen.moved.length > 0) parts.note(`Somebody has changed the document since you read it. ${seen.moved.map(({ from, to }) => `What stood in ${from} stands in ${to} now`).join(', ')}, and was changed there.`)
      const state = isObject(last?.writeControl) ? last.writeControl.requiredRevisionId : null
      return { document: id, state: isText(state) ? state : null, ...said }
    }
    if (!isTooOld(answer)) throw new NotDone(`Google has refused the change, and nothing in the document is different: ${messageIn(answer)}`)
    if (time === TIMES) throw new NotDone('Somebody is writing in this document so fast that it was another one each of three times. Nothing in it was changed. Try it again in a minute.')
    await wait(200 * time + Math.floor(Math.random() * 200))
  }
}
const marksIn = ({ tabs }: Doc) => tabs.flatMap(({ named }) => named.filter(({ name }) => isOurMark(name)))
export const messageIn = ({ value }: AskedAnswer): string => {
  const error = isObject(value) && isObject(value.error) ? value.error : {}
  return startOf((isText(error.message) ? error.message : 'It does not say why.').replace(/\s+/g, ' '), 300)
}
export const isTooOld = (answer: AskedAnswer): boolean => /revision/i.test(messageIn(answer))

/** Who has changed the document last, when Drive tells it to this account. The right for documents alone is not enough for that. */
export async function lastChange(parts: Asks, id: string): Promise<JsonObject> {
  try {
    const { places, values } = valuesFor({ fields: 'modifiedTime,lastModifyingUser(displayName,me)', supportsAllDrives: true })
    const { status, value } = await parts.ask({ method: 'GET', at: 'drive', path: '/files/{document}', query: places }, { ...values, document: id }, { takes: [403, 404] })
    if (status !== 200 || !isObject(value)) return {}
    const user = isObject(value.lastModifyingUser) ? value.lastModifyingUser : {}
    return user.me === true ? {} : { ...(isText(user.displayName) && { changedBy: user.displayName }), ...(isText(value.modifiedTime) && { changedAt: value.modifiedTime }) }
  } catch (error) {
    // it is only good to know
    if (refusalIn(error) !== null) return {}
    throw error
  }
}

/** Stands for a number that Google gives out with its answer. No text that is written has this sign in it. */
const NOT_MADE_YET = '\ue000made'
const KEYS = { header: 'createHeader', footer: 'createFooter', note: 'createFootnote' } as const
const IDS = { header: 'headerId', footer: 'footerId', note: 'footnoteId' } as const
const madeIn = ({ tabs }: Doc, kind: keyof typeof KEYS): Part[] => tabs.flatMap((tab) => ({ header: tab.headers, footer: tab.footers, note: tab.notes })[kind])
function madeBy(reply: JsonObject | undefined, kind: keyof typeof KEYS): string | null {
  for (const one of Array.isArray(reply?.replies) ? reply.replies : []) {
    const made = isObject(one) ? one[KEYS[kind]] : null
    if (isObject(made) && isText(made[IDS[kind]])) return made[IDS[kind]] as string
  }
  return null
}
/** Fills the part that was made just now, or by the try before this one. `made`: its number, when Google has told it. Without it, the new one that is empty. */
async function fillMade(parts: FunctionParts, document: string, doc: Doc | null, then: JsonObject, made: string | null = null): Promise<JsonObject | null> {
  const had = then.had as string[]
  const id = made ?? madeIn(doc!, then.made as keyof typeof KEYS).find((part) => !had.includes(part.id) && part.blocks.every((block) => block.kind === 'paragraph' && wordsOf(block).trim() === ''))?.id
  // somebody has written into it already, or it was filled
  if (id === undefined) return null
  const requests = JSON.parse(JSON.stringify(then.requests).replaceAll(NOT_MADE_YET, id)) as Json[]
  return (await sent(parts, 'POST', '/documents/{document}:batchUpdate', { at: 'docs', values: { document }, body: { requests } })).value as unknown as JsonObject
}

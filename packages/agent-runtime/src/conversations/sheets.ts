/**
 * What stands beside a conversation (TLK-1, docs/agents/sheets.md): for the agent that makes it, and for the person who looks at it and changes it by hand.
 * It lies with the conversation, encrypted with the same key, and with the signs of what the area hides. So everybody who reads one sees what they may.
 */
import { parseJson } from '@nexgile/agent-spec/json-text'
import { isFiltered, SHEET_LIMITS, type SheetContent, textOfSheet, viewOf, withByHand } from '@nexgile/agent-spec/sheets'
import { signsIn } from '../content-checks/signs.ts'
import { type Clock, isHiddenFromAgents, type Json, type Observations, type RunScope } from '../contracts/index.ts'
import type { ChatBefore, ChatTurn } from '../interpreter/index.ts'
import { fileOfCase } from '../people/case-files.ts'
import { addAreaEvent, readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { aboutData, headOf, isTooLargeSheet, sizeOfSheet, textsOfSheet, whyNoChart, withChecked } from '../sheets/content.ts'
import { drawDiagram, type DrawsDiagrams } from '../sheets/diagram.ts'
import { cleanPage, saysSomething } from '../sheets/page.ts'
import { shownSheet } from '../sheets/shown.ts'
import type { Keeping, KeptVersion, OpenSheet, SheetThere, TalkSheets, VersionToKeep } from '../sheets/types.ts'
import { addSheetVersion, type AreaTx, type ConversationRow, getSheet, getTurn, listSheets, type NewSheetVersion, sha256, type SheetHeadRow, type SheetKept, type SheetRow, type Store } from '../store/index.ts'
import { refused, type Shown } from './talking.ts'
import type { TalkTexts } from './texts.ts'
import type { SheetChange, SheetInTalk, SheetSaved, SheetVersionView, TalkRefused, WholeSheetView } from './types.ts'

export interface SheetsOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
  texts: TalkTexts
  /** Draws a diagram of which a person has changed the text. */
  draw?: DrawsDiagrams
}
type ChosenSheets = NonNullable<ChatBefore['sheets']>
/** The rules of the area for what a person writes. */
type Checks = (value: Json) => Promise<{ value: Json } | { refusal: TalkRefused }>

/** Files that a browser shows as a picture, and no program among them: SVG can hold one. */
const PICTURES = /^image\/(?:png|jpeg|webp|gif)$/

/** What the next answer hears of: the newest version of each sheet that it may see, and the one that the person has open. `rests`: what was read for them. */
export async function chosenSheets(tx: AreaTx, conversation: string, isForAll: boolean, open: OpenSheet | undefined): Promise<{ sheets: ChosenSheets; rests: string[][] }> {
  const rows = (await listSheets(tx, conversation)).filter((row) => !isForAll || row.isForAll)
  const newest = [...new Map(rows.map((row) => [row.number, row])).values()]
  const looked = open && rows.find((row) => row.number === open.sheet && row.version === open.version)
  return {
    sheets: { isForAll, there: newest.map(({ number, version }) => ({ sheet: number, version })), ...(looked && { open: { sheet: looked.number, version: looked.version } }) },
    rests: [...newest, ...(looked ? [looked] : [])].map(({ rests }) => rests),
  }
}

const MESSAGES: Readonly<Record<Exclude<SheetKept['kind'], 'kept'>, string>> = {
  gone: 'This conversation takes nothing any more.',
  no_such_sheet: 'There is no such sheet any more.',
  too_many_sheets: `A conversation has room for ${SHEET_LIMITS.sheets} sheets, and it has so many. Make the next version of one that is there.`,
  too_many_versions: `A sheet has at most ${SHEET_LIMITS.versions} versions, and this one has so many. Make a new sheet from it.`,
  changed: 'The sheet has changed in the meantime.',
}

export class Sheets {
  constructor(private readonly options: SheetsOptions) {}

  /** For one answer. `open`: what the message says of the sheet that the person sees. */
  async forAnswer(scope: RunScope, { conversation, turn }: Pick<ChatTurn, 'conversation' | 'turn'>, chosen: ChosenSheets, open: OpenSheet | undefined, observations: Pick<Observations, 'answers'> | undefined): Promise<TalkSheets> {
    const { store, keys, texts } = this.options
    const { areaId } = scope
    const { isForAll } = chosen
    const { rows, key } = await store.inArea(areaId, async (tx) => ({ rows: await listSheets(tx, conversation), key: await readCaseKey(keys, tx, scope) }), 'conversations.sheets')
    const there: SheetThere[] = []
    for (const { sheet, version } of chosen.there) {
      const row = rows.find((one) => one.number === sheet && one.version === version)
      const head = row && (await texts.openSheetHead({ areaId, runId: row.runId }, key, row.head))
      if (head) there.push({ ...head, sheet, version, kind: row.kind, by: row.by })
    }
    const read = async (sheet: number, version?: number): Promise<KeptVersion | null> => {
      const row = await store.inArea(areaId, async (tx) => {
        if (!isForAll || version !== undefined) return getSheet(tx, conversation, sheet, version)
        const newest = (await listSheets(tx, conversation, sheet)).findLast((one) => one.isForAll)
        return newest ? getSheet(tx, conversation, sheet, newest.version) : null
      }, 'conversations.sheet')
      return row && (!isForAll || row.isForAll) ? this.opened(areaId, key, row) : null
    }
    const looked = chosen.open && open && (await read(chosen.open.sheet, chosen.open.version))
    return {
      there,
      ...(looked && { open: { sheet: looked.sheet, version: looked.version, ...(open.view && { view: open.view }), ...(open.lines && { lines: open.lines }), about: 'data' in looked.content ? aboutData(looked.content.data, open.view, open.lines) : '' } }),
      read,
      answers: async (receipts) => (observations ? (await observations.answers(scope, receipts)).map((answer) => answer && { output: answer.tool.kind === 'code' ? printed(answer.output) : answer.output, at: answer.at }) : receipts.map(() => null)),
      picture: async (file) => {
        const found = await store.inArea(areaId, (tx) => fileOfCase(tx, scope.caseId, file), 'conversations.picture')
        const one = found && (found.ofRun ?? found.ofAnswer)
        return one && !(found.ofRun && isHiddenFromAgents(found.ofRun)) && PICTURES.test(one.type) ? { name: one.name, media: one.type } : null
      },
      keep: (version) => this.keep(scope, version, { conversationId: conversation, by: 'agent', isForAll, runId: scope.runId, turn, requestKey: `${scope.runId}/${version.key}` }),
    }
  }

  private async keep(scope: Pick<RunScope, 'areaId' | 'caseId'>, version: VersionToKeep, of: Pick<NewSheetVersion, 'conversationId' | 'by' | 'isForAll' | 'runId' | 'turn' | 'requestKey'>): Promise<Keeping> {
    const kept = await this.write(scope, version, of)
    if (kept.kind !== 'kept') return { kind: 'refused', message: MESSAGES[kept.kind] }
    const { number, digest, size, version: made } = kept.row
    return { kind: 'kept', sheet: number, version: made, digest, size, isNew: kept.isNew }
  }

  /** `newest`: the newest version that whoever makes this one has seen. */
  private async write({ areaId, caseId }: Pick<RunScope, 'areaId' | 'caseId'>, { sheet, basedOn, title, content, rests }: Omit<VersionToKeep, 'key'>, of: Pick<NewSheetVersion, 'conversationId' | 'by' | 'isForAll' | 'runId' | 'turn' | 'requestKey' | 'newest'> & { /** Signs of what the person has typed. */ own?: readonly string[]; /** What goes with a new version in the same transaction. */ alsoWrite?(tx: AreaTx, made: SheetHeadRow): Promise<void> }): Promise<SheetKept> {
    const { store, clock, keys, texts } = this.options
    const { own = [], alsoWrite, ...row } = of
    const key = await store.inArea(areaId, (tx) => readCaseKey(keys, tx, { areaId, caseId }), 'conversations.key')
    if (!key) return { kind: 'gone' }
    const { head, body } = await texts.closeSheet({ areaId, runId: of.runId }, key, { ...headOf(title, content), ...(own.length > 0 && { own }) }, content)
    return store.inArea(areaId, async (tx) => {
      const kept = await addSheetVersion(tx, {
        ...row, number: sheet, basedOn, kind: content.kind, head, body, digest: sha256(body), size: sizeOfSheet(content), rests, at: clock.now(), mostSheets: SHEET_LIMITS.sheets, mostVersions: SHEET_LIMITS.versions,
      })
      if (kept.kind === 'kept' && kept.isNew) await alsoWrite?.(tx, kept.row)
      return kept
    }, 'conversations.keep_sheet')
  }

  // --- For people -------------------------------------------------------------------------------------------------------------------------

  private async rowsOf(areaId: string, { id, caseId }: Pick<ConversationRow, 'id' | 'caseId'>, sheet?: number): Promise<{ rows: SheetHeadRow[]; key: Uint8Array | null }> {
    const { store, keys } = this.options
    return store.inArea(areaId, async (tx) => ({ rows: await listSheets(tx, id, sheet), key: await readCaseKey(keys, tx, { areaId, caseId }) }), 'conversations.sheets')
  }

  private async viewOf(areaId: string, key: Uint8Array | null, row: SheetHeadRow, shown: Shown): Promise<SheetVersionView> {
    const { own: _, title = null, columns, ...head } = (await this.options.texts.openSheetHead({ areaId, runId: row.runId }, key, row.head)) ?? { title: null }
    const { version, kind, by, basedOn, madeAt: at, turn, size } = row
    return { ...head, title: title && (await shown(title)), ...(columns && { columns: await Promise.all(columns.map(async (one) => ({ ...one, title: await shown(one.title) }))) }), version, kind, by, basedOn, at, turn, size }
  }

  /** What stands above these versions, for the steps of an answer that have made or read them. */
  async titled<Part extends { sheet?: { sheet: number; version: number }; title: string }>(areaId: string, { id, caseId }: Pick<ConversationRow, 'id' | 'caseId'>, parts: readonly Part[], shown: Shown): Promise<Part[]> {
    if (parts.every(({ sheet }) => !sheet)) return [...parts]
    const { rows, key } = await this.rowsOf(areaId, { id, caseId })
    return Promise.all(parts.map(async (part) => {
      const row = part.sheet && rows.find(({ number, version }) => number === part.sheet!.sheet && version === part.sheet!.version)
      const title = row && (await this.options.texts.openSheetHead({ areaId, runId: row.runId }, key, row.head))?.title
      return title ? { ...part, title: await shown(title) } : part
    }))
  }

  /** The newest version of each, in the order in which they came. `shown`: what this reader sees in the place of a sign. */
  async list(areaId: string, conversation: ConversationRow, shown: Shown): Promise<SheetInTalk[]> {
    const { rows, key } = await this.rowsOf(areaId, conversation)
    const of = Map.groupBy(rows, ({ number }) => number)
    return Promise.all([...of].map(async ([sheet, all]) => ({ sheet, versions: all.length, ...(await this.viewOf(areaId, key, all.at(-1)!, shown)) })))
  }

  /** For whoever tries a draft: the versions that this answer has made, and those that the person has made by hand between it and the answer before. */
  async ofTurn(areaId: string, conversation: Pick<ConversationRow, 'id' | 'caseId'>, turn: number, shown: Shown): Promise<Array<SheetVersionView & { sheet: number }>> {
    const { rows, key } = await this.rowsOf(areaId, conversation)
    const own = rows.filter((row) => row.turn === turn || (row.by === 'person' && row.turn === turn - 1))
    return Promise.all(own.map(async (row) => ({ ...(await this.viewOf(areaId, key, row, shown)), sheet: row.number })))
  }

  /** What stands in this version. Null: nobody can read it any more. */
  async contentOf(areaId: string, { id, caseId }: Pick<ConversationRow, 'id' | 'caseId'>, sheet: number, version: number, shown: Shown): Promise<SheetContent | null> {
    const { store, keys, texts } = this.options
    const { row, key } = await store.inArea(areaId, async (tx) => ({ row: await getSheet(tx, id, sheet, version), key: await readCaseKey(keys, tx, { areaId, caseId }) }), 'conversations.sheet')
    const content = row && (await texts.openSheet({ areaId, runId: row.runId }, key, row.body))
    return content && shownSheet(content, shown)
  }

  /**
   * The person changes sheets while they try a draft: the changes come with their next message, each made from the version that the one before has made. When that message was
   * refused after its changes were kept, they come once more, and what is there already is not kept twice.
   */
  async changeBefore(areaId: string, conversation: ConversationRow, changes: ReadonlyArray<{ sheet: number; change: SheetChange }>, check: Checks): Promise<Array<{ sheet: number; asked: number; version: number }> | TalkRefused> {
    const made: Array<{ sheet: number; asked: number; version: number }> = []
    for (const { sheet, change } of changes) {
      const { rows } = await this.rowsOf(areaId, conversation, sheet)
      const newer = rows.filter(({ version }) => version > change.newest)
      // nobody was told of a version that came with a message that was refused
      const isOfRefused = newer.every(({ by, turn, version }) => by === 'person' && turn === conversation.turns && !made.some((one) => one.sheet === sheet && one.version === version))
      const newest = isOfRefused ? (rows.at(-1)?.version ?? change.newest) : change.newest
      const from = made.findLast((one) => one.sheet === sheet && one.asked === change.from)?.version ?? change.from
      const saved = await this.change(areaId, conversation, sheet, { ...change, from, newest, key: `try ${JSON.stringify([conversation.turns, sheet, change])}` }, check)
      if ('kind' in saved) return saved
      made.push({ sheet, asked: change.newest + 1, version: saved.version })
    }
    return made
  }

  /** One version, or the newest one. Null: there is no such one. */
  async read(areaId: string, conversation: ConversationRow, sheet: number, version: number | undefined, shown: Shown): Promise<WholeSheetView | null> {
    const { rows, key } = await this.rowsOf(areaId, conversation, sheet)
    const versions = await Promise.all(rows.map((row) => this.viewOf(areaId, key, row, shown)))
    const about = version === undefined ? versions.at(-1) : versions.find((one) => one.version === version)
    if (!about) return null
    const whole = await this.options.store.inArea(areaId, (tx) => getSheet(tx, conversation.id, sheet, about.version), 'conversations.sheet')
    if (!whole) return null
    const content = await this.options.texts.openSheet({ areaId, runId: whole.runId }, key, whole.body)
    return { ...about, sheet, content: content && (await shownSheet(content, shown)), versions }
  }

  /** What the message says of the sheet that the person sees. Undefined: it is not there. The person filters what they read, and so the lines are looked for in that. */
  async looks(areaId: string, conversation: ConversationRow, { sheet, version, view }: Pick<OpenSheet, 'sheet' | 'version' | 'view'>, shown: Shown): Promise<OpenSheet | undefined> {
    const { store, keys } = this.options
    const { row, key } = await store.inArea(areaId, async (tx) => ({ row: await getSheet(tx, conversation.id, sheet, version), key: await readCaseKey(keys, tx, { areaId, caseId: conversation.caseId }) }), 'conversations.sheet')
    if (!row) return undefined
    if (!view || (!isFiltered(view) && !view.sort)) return { sheet, version }
    const content = await this.options.texts.openSheet({ areaId, runId: row.runId }, key, row.body)
    if (!content || !('data' in content)) return { sheet, version }
    const read = (await shownSheet(content, shown)) as typeof content
    return { sheet, version, view, ...(!Bun.deepEquals(read.data, content.data) && { lines: viewOf(read.data, view) }) }
  }

  /** The signs of what people have typed into the sheets of this conversation. */
  async ownSigns(areaId: string, conversation: Pick<ConversationRow, 'id' | 'caseId'>): Promise<string[]> {
    const { rows, key } = await this.rowsOf(areaId, conversation)
    const heads = await Promise.all(rows.filter(({ by }) => by === 'person').map((row) => this.options.texts.openSheetHead({ areaId, runId: row.runId }, key, row.head)))
    return [...new Set(heads.flatMap((head) => head?.own ?? []))]
  }

  /**
   * Keeps what a person has changed as the next version. Without a change, an older version becomes the newest one again.
   */
  async change(areaId: string, conversation: ConversationRow, sheet: number, { from, newest, title, text, cells, key: name }: SheetChange, check: Checks): Promise<SheetSaved | TalkRefused> {
    const { store, keys, clock, draw = drawDiagram } = this.options
    const { id, caseId, personId, package: pkg, agent } = conversation
    const { row, key, last } = await store.inArea(areaId, async (tx) => ({ row: await getSheet(tx, id, sheet, from), key: await readCaseKey(keys, tx, { areaId, caseId }), last: await getTurn(tx, id, { number: conversation.turns }) }), 'conversations.sheet')
    const before = row && (await this.opened(areaId, key, row))
    if (!row || !before || !last) return NO_SUCH_SHEET
    const wanted = changed(before, { title, text, cells })
    if ('kind' in wanted) return wanted
    const large = isTooLargeSheet(wanted.content)
    if (large !== null) return refused('sheet_wrong', large)
    const given = textsOfSheet(wanted.title, wanted.content)
    const looked = await check(given)
    if ('refusal' in looked) return looked.refusal
    const clean = withChecked(wanted.title, wanted.content, given, looked.value as typeof given)
    if (!clean) return refused('sheet_wrong', 'Something that this area hides stands in the page in pieces, so it cannot be hidden. Write it in one piece, or leave it out.')
    let content = asBefore(clean.content, before.content)
    // whoever sends back what they have read has changed nothing
    if (from === newest && clean.title === before.title && content === before.content) return { sheet, version: from, isNew: false }
    if (content.kind === 'diagram' && content !== before.content) {
      const drawn = await draw(content.text)
      content = 'problem' in drawn ? { ...content, drawn: null, problem: drawn.problem } : { ...content, drawn: drawn.drawn, problem: null }
    }
    const why = content.kind === 'chart' ? whyNoChart(content) : null
    if (why !== null) return refused('sheet_wrong', why)
    const known = new Set(signsOf(before))
    const own = signsOf({ title: clean.title, content }).filter((sign) => !known.has(sign))
    const kept = await this.write({ areaId, caseId }, { sheet, basedOn: from, title: clean.title, content, rests: before.rests }, {
      conversationId: id, by: 'person', newest, isForAll: row.isForAll, runId: last.runId, turn: last.number, requestKey: `person/${name === undefined ? crypto.randomUUID() : sha256(name)}`, own,
      alsoWrite: async (tx, made) => {
        await addAreaEvent(tx, clock, { type: 'conversation.sheet_changed', v: 1, actor: { kind: 'person', id: personId }, details: { conversation: id, person: personId, package: pkg, agent, sheet, version: made.version, from, digest: made.digest } })
      },
    })
    switch (kept.kind) {
      case 'kept': return { sheet, version: kept.row.version, isNew: kept.isNew }
      case 'changed': return { ...refused('sheet_changed', 'Somebody else was faster: there is a newer version. Look at it first, or keep yours as the next one.'), newest: kept.newest }
      case 'too_many_versions': return refused('sheet_full', MESSAGES.too_many_versions)
      default: return NO_SUCH_SHEET
    }
  }

  private async opened(areaId: string, key: Uint8Array | null, row: SheetRow): Promise<KeptVersion | null> {
    const { texts } = this.options
    const place = { areaId, runId: row.runId }
    const [head, content] = [await texts.openSheetHead(place, key, row.head), await texts.openSheet(place, key, row.body)]
    return head && content && { sheet: row.number, version: row.version, kind: row.kind, title: head.title, basedOn: row.basedOn, content, rests: row.rests }
  }
}

type Changed = { title: string | null; content: SheetContent }
/** What the person wants instead, before anything has looked at it. */
function changed({ title, content }: KeptVersion, change: Pick<SheetChange, 'title' | 'text' | 'cells'>): Changed | TalkRefused {
  const name = change.title === undefined ? title : change.title.trim() || null
  if (name !== null && name.length > SHEET_LIMITS.title) return refused('sheet_wrong', `A title has at most ${SHEET_LIMITS.title} characters.`)
  const { text, cells } = change
  if (text !== undefined) {
    if (textOfSheet(content) === null) return refused('sheet_wrong', 'This has no text that could be written anew.')
    if (text.trim() === '') return refused('sheet_wrong', 'Nothing would be left of the text.')
    if (content.kind === 'page') {
      const { html, refused: out } = cleanPage(text)
      return saysSomething(html) ? { title: name, content: { kind: 'page', html, refused: out } } : refused('sheet_wrong', 'Nothing of this page can be seen.')
    }
    if (content.kind === 'diagram') return text.length > SHEET_LIMITS.diagram ? refused('sheet_wrong', `The text of a diagram has at most ${SHEET_LIMITS.diagram} characters.`) : text === content.text ? { title: name, content } : { title: name, content: { kind: 'diagram', text, drawn: null, problem: null } }
    return { title: name, content: { ...content, text } as SheetContent }
  }
  if (cells?.length) {
    if (!('data' in content)) return refused('sheet_wrong', 'This has no cells.')
    const next = withByHand(content.data, cells)
    if (!next.ok) return { ...refused('sheet_wrong', 'A cell cannot be so.'), cell: { line: next.line, column: next.column, why: next.why } }
    return { title: name, content: { ...content, data: next.data } }
  }
  return { title: name, content }
}

const signsOf = ({ title, content }: Changed): string[] => [...new Set(signsIn(JSON.stringify(textsOfSheet(title, content))).map(({ sign }) => sign))]

/** The content of before, when this one says the same: the person has read values in the place of signs, and the checks have put the signs back. */
function asBefore(now: SheetContent, before: SheetContent): SheetContent {
  const text = textOfSheet(now)
  if (text !== null) return text === textOfSheet(before) ? before : now
  if (!('data' in now) || !now.data.byHand) return Bun.deepEquals(now, before) ? before : now
  const { byHand, ...data } = now.data
  const left = byHand.filter(({ was, is }) => was !== is)
  const next = { ...now, data: { ...data, ...(left.length > 0 && { byHand: left }) } }
  return Bun.deepEquals(next, before) ? before : next
}

const NO_SUCH_SHEET = refused('no_such_sheet', 'This is not there any more.')

/** What a program has printed: a list when it is written as JSON, and else a text, in which there is no list. */
export function printed(output: Json): Json {
  const { output: text } = output as { output: string }
  try {
    return parseJson(text)
  } catch {
    return text
  }
}

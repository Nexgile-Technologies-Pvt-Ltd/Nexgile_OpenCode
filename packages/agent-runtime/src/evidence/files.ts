/**
 * What the record of an area holds of a time, as files for an auditor in one archive (GRD-1): tables, a page that says what is in them, and the digest of
 * each. They are made while they go out, so that a year of a large area needs no memory. No text of a case and no secret is in them.
 */
import { createHash } from 'node:crypto'
import { AREA_FACT_IDS, type AreaFactId, hasExceptions, PROOF_IDS } from '@nexgile/agent-spec/content-rules'
import { Zip, ZipDeflate } from 'fflate'
import { dayAfter, startOfDay } from '../ledger/index.ts'
import { areaInWords, isForTests } from '../for-tests/index.ts'
import { type AreaRow, type AreaTx, changedAt, countProofDays, listAccessKeys, listAreaChanges, listExceptions, listProofDays, listRequestsOfTime, listRoleTimes, type RoleTime, type Span, type Store } from '../store/index.ts'
import { type CsvLanguage, csvRow, type CsvSeparator } from '../usage/csv.ts'
import { CHANGE_GROUPS, shownChange } from './changes.ts'
import { WORDS } from './words.ts'

/** A spreadsheet can still open it. */
export const MOST_LINES = 50_000
const PAGE = 1_000
type Cell = string | number

export interface EvidenceQuestion {
  area: Pick<AreaRow, 'id' | 'name' | 'timeZone' | 'settings'>
  /** Both days are in it. */
  from: string
  to: string
  at: Date
  /** Who asks for it. Null: a program with an access key. */
  by: string | null
  language: CsvLanguage
  separator: CsvSeparator
  /** The page of a run in the Console. */
  runPage(run: string): string
  mostLines?: number
}

/** The days from one to another, both with it, as the clocks of the area show them. */
export function spanOf({ from, to }: { from: string; to: string }, timeZone: string): Span {
  const start = (day: string): Date => startOfDay(Number(day.slice(0, 4)), Number(day.slice(5, 7)), Number(day.slice(8, 10)), timeZone)
  return { from: start(from), to: start(dayAfter(to, 1)) }
}

const moment = (at: Date | null): string => at?.toISOString() ?? ''

/** Page after page until one is empty: how many lines a page has at most is a matter of the store. `on`: from where the next one goes on. */
async function* pages<Row, On>(read: (on: On | undefined) => Promise<readonly Row[]>, on: (last: Row) => On): AsyncGenerator<Row> {
  let place: On | undefined
  for (;;) {
    const page = await read(place)
    if (page.length === 0) return
    yield* page
    place = on(page.at(-1)!)
  }
}

/** The text of a word that the record has. One that only a newer version of the Runtime knows stands there itself: nobody should miss a whole archive for it. */
const said = (texts: Readonly<Record<string, string>>, word: string | null): string => (word === null ? '' : (texts[word] ?? word))

/** The lines of each file, its heading first. */
function tables(store: Store, { area, from, to, language, runPage }: EvidenceQuestion): Array<{ name: string; lines: AsyncGenerator<Cell[]> }> {
  const { kinds, changes, by, columns: c, ...words } = WORDS[language]
  const span = spanOf({ from, to }, area.timeZone)
  const inArea = <T>(work: (tx: AreaTx) => Promise<T>): Promise<T> => store.inArea(area.id, work, 'evidence.files')
  const who = ({ kind, name }: ReturnType<typeof shownChange>['by']): string => (kind === 'person' ? (name ?? words.gone) : [said(by, kind), name].filter(Boolean).join(': '))
  const person = (id: string | null, name: string | null): string => name ?? (id === null ? '' : words.gone)

  async function* counts(): AsyncGenerator<Cell[]> {
    yield [c.kind, c.count, c.exceptions]
    const found = await inArea((tx) => countProofDays(tx, { from, to }))
    for (const kind of PROOF_IDS) yield [kinds[kind], found[kind]![0], found[kind]![1] ?? '']
  }
  async function* exceptions(): AsyncGenerator<Cell[]> {
    yield [c.at, c.kind, c.why, c.run, c.event, c.link]
    for await (const { at, kind, about, runId, number } of pages((before: Awaited<ReturnType<typeof listExceptions>>[number] | undefined) => inArea((tx) => listExceptions(tx, span, { limit: PAGE, ...(before && { before }) })), (last) => last)) {
      yield [moment(at), said(kinds, kind), wordsAbout(about), runId ?? '', number ?? '', runId === null ? '' : runPage(runId)]
    }
  }
  async function* changed(): AsyncGenerator<Cell[]> {
    yield [c.at, c.change, c.about, c.more, c.by, c.reason, c.event]
    const types = Object.values(CHANGE_GROUPS).flat()
    for await (const row of pages((before: { at: Date; number: number } | undefined) => inArea((tx) => listAreaChanges(tx, span, { types, limit: PAGE, ...(before && { before }) })), (last) => last)) {
      const one = shownChange(row)
      yield [moment(one.at), said(changes, one.kind), one.about ?? '', one.more ?? '', who(one.by), one.reason ?? '', one.number]
    }
  }
  async function* roles(): AsyncGenerator<Cell[]> {
    yield [c.person, c.email, c.role, c.since, c.givenBy, c.reason, c.until, c.endedBy, c.reasonEnd]
    for await (const one of pages((after: { at: Date; key: string } | undefined) => inArea((tx) => listRoleTimes(tx, { during: span, limit: PAGE, ...(after && { after }) })), (last: RoleTime) => ({ at: changedAt(last)!, key: last.key }))) {
      yield [
        person(one.personId, one.personName), one.personEmail ?? '', one.role, moment(one.since), person(one.givenBy, one.givenByName), one.reason ?? '', moment(one.until),
        one.end === null ? '' : one.takenBy === null ? said(words.ends, one.end) : person(one.takenBy, one.takenByName), one.takenReason ?? '',
      ]
    }
  }
  async function* keys(): AsyncGenerator<Cell[]> {
    yield [c.key, c.start, c.role, c.created, c.by, c.ends, c.ended, c.used]
    for await (const one of pages((before: { createdAt: Date; id: string } | undefined) => inArea((tx) => listAccessKeys(tx, { limit: PAGE, ...(before && { before }) })), (last) => last)) {
      const until = one.revokedAt ?? one.endsAt
      if (one.createdAt < span.to && until > span.from) yield [one.name, one.start, one.role, moment(one.createdAt), person(one.createdBy, one.createdByName), moment(one.endsAt), moment(one.revokedAt), moment(one.lastUsedAt)]
    }
  }
  async function* days(): AsyncGenerator<Cell[]> {
    yield [c.day, c.isWhole, ...PROOF_IDS.flatMap((kind) => (hasExceptions(kind) ? [kinds[kind], words.exceptionsOf(kinds[kind])] : [kinds[kind]])), ...AREA_FACT_IDS.flatMap((fact) => [words.least(fact), words.most(fact)])]
    const noted = new Map((await inArea((tx) => listProofDays(tx, { from, to }))).map((day) => [day.day, day]))
    for (let day = from; day <= to; day = dayAfter(day, 1)) {
      const { counts: its = null, facts = null, isWhole = false } = noted.get(day) ?? {}
      const range = (fact: AreaFactId): Cell[] => (facts?.[fact] ?? ['', '']).map((value) => value ?? words.endless)
      yield [day, isWhole ? words.yes : words.no, ...PROOF_IDS.flatMap((kind) => (its?.[kind] ?? ['', '']).slice(0, hasExceptions(kind) ? 2 : 1).map((n) => n ?? '')), ...AREA_FACT_IDS.flatMap(range)]
    }
  }
  async function* requests(): AsyncGenerator<Cell[]> {
    const { what, by: came, answer, why } = words.requests
    yield [c.number, c.kind, c.laws, c.came, c.cameBy, c.due, c.wasDue, c.answered, c.answer, c.whyNot, c.done]
    for await (const one of pages((after: number | undefined) => inArea((tx) => listRequestsOfTime(tx, { from, to }, { after: after ?? 0, limit: PAGE })), ({ number }) => number)) {
      yield [one.number, said(what, one.what), one.laws.join(', '), one.cameOn, said(came, one.cameBy), one.dueOn, one.wasDueOn ?? '', one.answeredOn ?? '', said(answer, one.answer), said(why, one.why), one.doneOn ?? '']
    }
  }
  return [
    { name: 'counts.csv', lines: counts() }, { name: 'exceptions.csv', lines: exceptions() }, { name: 'changes.csv', lines: changed() }, { name: 'roles.csv', lines: roles() }, { name: 'keys.csv', lines: keys() }, { name: 'days.csv', lines: days() }, { name: 'requests.csv', lines: requests() },
  ]
}

/** The words of the record about an exception: names of steps, kinds of gaps and codes. */
export function wordsAbout(about: unknown): string {
  if (about === null || about === undefined) return ''
  if (typeof about !== 'object') return String(about)
  if (Array.isArray(about)) return about.map((one: unknown) => (typeof one === 'object' && one !== null && 'kind' in one ? String(one.kind) : String(one))).join(', ')
  const { package: name, version, tests } = about as { package?: unknown; version?: unknown; tests?: unknown }
  return [[name, version].filter(Boolean).join(' '), Array.isArray(tests) ? tests.join(', ') : ''].filter(Boolean).join(': ')
}

/** The archive, piece by piece. */
export async function* evidenceArchive(store: Store, question: EvidenceQuestion): AsyncGenerator<Uint8Array> {
  const { area, from, to, at, by, language, separator, mostLines = MOST_LINES } = question
  const encoder = new TextEncoder()
  const digests: Array<[name: string, digest: string]> = []
  const cut: string[] = []
  let ready: Uint8Array[] = []
  const zip = new Zip((error, piece) => {
    if (error) throw error
    ready.push(piece)
  })
  const out = (): Uint8Array[] => {
    const pieces = ready
    ready = []
    return pieces
  }
  async function* add(name: string, texts: AsyncIterable<string> | Iterable<string>, isListed = true): AsyncGenerator<Uint8Array> {
    const file = new ZipDeflate(name, { level: 6 })
    file.mtime = at
    zip.add(file)
    const digest = createHash('sha256')
    let text = ''
    const push = (isLast: boolean): void => {
      const bytes = encoder.encode(text)
      digest.update(bytes)
      file.push(bytes, isLast)
      text = ''
    }
    for await (const one of texts) {
      text += one
      if (text.length >= 64 * 1024) {
        push(false)
        yield* out()
      }
    }
    push(true)
    yield* out()
    if (isListed) digests.push([name, digest.digest('hex')])
  }
  for (const { name, lines } of tables(store, question)) {
    yield* add(name, (async function* () {
      let count = -1
      for await (const cells of lines) {
        if (++count > mostLines) {
          cut.push(name)
          return
        }
        // without this mark, Excel takes the letters of a file for those of its own country
        yield `${count === 0 ? '\ufeff' : ''}${csvRow(cells, separator)}`
      }
    })())
  }
  const readme = WORDS[language].readme({ area: areaInWords(area.name, isForTests(area), language), id: area.id, from, to, timeZone: area.timeZone, at: at.toISOString(), by, cut, most: mostLines, check: `bun run apps/agent-runtime/src/main.ts record check --area ${area.id}` })
  yield* add('README.txt', [`${readme.join('\r\n')}\r\n`])
  yield* add('SHA256SUMS', [digests.map(([name, digest]) => `${digest}  ${name}\n`).join('')], false)
  zip.end()
  yield* out()
}

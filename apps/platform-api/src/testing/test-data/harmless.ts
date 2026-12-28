/**
 * Makes the rows of uploaded tables harmless (OLD-8), as a person decided for each column, and checks what came out:
 *
 * - what the finder of personal data still finds in the columns that were not replaced or removed;
 * - values of a column that was replaced or removed, seen in another column (`customer 4711` in a text);
 * - small groups: fewer than five people with the same values in the columns that others can know. They are listed, for a person to
 *   judge; the first two stop the set.
 *
 * Nothing here writes a value anywhere but into the rows it gives back. The rows are changed in place: an upload of 50 MB is some
 * hundred MB as rows, and is not wanted twice.
 */
import { TEST_DATA_LIMITS, type TestDataChecks, type TestDataDecisionProblem, type TestDataStep, type TestDataTableDecisions, type TestDataTableFacts } from '@nexgile/platform-client/schemas/specs-test-data'
import { findInText, judgeTable, type PersonalDataKind } from '@nexgile/shared/personal-data'
import { calendarDay, dayNumber, FIRST_DAY, LAST_DAY, type MadeChance } from '@nexgile/shared/test-data'
import { cellTable, isPersonal, tidy, type TableRows } from './columns.ts'
import { readDate, writeDate, type DateFormat } from './dates.ts'
import { numberFormatOf, roundNumber } from './numbers.ts'
import { sameValue, SecretChance, SeenValues, StandIns, startOf } from './stand-ins.ts'

/** Dates move by a month at least and a year at most, forwards or back. */
const SHIFT_DAYS = { from: 30, to: 365 } as const

export interface DecisionProblem {
  table: number
  column: number | null
  why: TestDataDecisionProblem
}

/** What does not fit in the decisions: linked columns are treated the same way, or the rows of two tables no longer fit. */
export function decisionProblems(facts: readonly TestDataTableFacts[], decisions: readonly TestDataTableDecisions[]): DecisionProblem[] {
  const out: DecisionProblem[] = []
  if (decisions.length !== facts.length) return [{ table: Math.min(decisions.length, facts.length), column: null, why: 'columns' }]
  for (const [t, table] of facts.entries()) {
    const decided = decisions[t]!
    if (decided.columns.length !== table.columns.length) {
      out.push({ table: t, column: null, why: 'columns' })
      continue
    }
    if (decided.person !== null && (decided.person >= table.columns.length || table.columns[decided.person]!.kind === 'empty')) out.push({ table: t, column: null, why: 'person' })
    for (const [c, column] of table.columns.entries()) {
      const { rule, step } = decided.columns[c]!
      if (!column.rules.includes(rule)) out.push({ table: t, column: c, why: 'rule' })
      else if ((rule === 'round') !== (step !== null) || (rule === 'round' && (typeof step === 'number') !== (column.kind === 'number'))) out.push({ table: t, column: c, why: 'step' })
      else if (column.link) {
        const parent = decisions[column.link.table]?.columns[column.link.column]?.rule
        // a removed link leaves rows without a parent, which is a choice; a removed parent leaves links to nothing
        const fits = rule === 'remove' || (rule === parent && (rule === 'keep' || rule === 'replace'))
        if (!fits) out.push({ table: t, column: c, why: 'linked' })
      }
    }
  }
  return out
}

// ── the work ────────────────────────────────────────────────────────────────

interface Place {
  table: number
  column: number
}

/** Which columns get their stand-ins from the same place: linked ones, those of one personal kind, and those of the same heading. */
function groupsOf(facts: readonly TestDataTableFacts[], decisions: readonly TestDataTableDecisions[]): Place[][] {
  const groups = new Map<string, Place[]>()
  const root = (table: number, column: number, seen = 0): Place => {
    const link = facts[table]!.columns[column]!.link
    return link && seen < 20 ? root(link.table, link.column, seen + 1) : { table, column }
  }
  for (const [t, table] of facts.entries())
    for (const [c] of table.columns.entries()) {
      if (decisions[t]!.columns[c]!.rule !== 'replace') continue
      const at = root(t, c)
      const column = facts[at.table]!.columns[at.column]!
      const key = isPersonal(column.kind) ? column.kind : table.columns[c]!.link || column.isKey ? `${at.table}:${at.column}` : `${column.kind} ${column.name.toLowerCase()}`
      groups.set(key, [...(groups.get(key) ?? []), { table: t, column: c }])
    }
  return [...groups.values()]
}

const FIRST_NAME = /first|given|vor|pr[ée]nom/i

/** Whose row each one is, as a text that is the same in all tables: followed through links up to the table of people. */
function personOf(tables: readonly TableRows[], facts: readonly TestDataTableFacts[], decisions: readonly TestDataTableDecisions[]): (table: number, row: readonly string[]) => string | null {
  const byId = new Map<string, Map<string, readonly string[]>>()
  const rowOf = ({ table, column }: Place, id: string) => {
    const key = `${table}:${column}`
    let rows = byId.get(key)
    if (!rows) byId.set(key, (rows = new Map(tables[table]!.rows.map((r) => [r[column]!.trim(), r]))))
    return rows.get(id)
  }
  const find = (table: number, row: readonly string[], depth: number): string | null => {
    const column = decisions[table]!.person
    if (column === null) return null
    const id = row[column]!.trim()
    if (id === '') return null
    const link = facts[table]!.columns[column]!.link
    if (link && depth < 10 && link.table !== table) {
      const next = rowOf(link, id)
      const further = decisions[link.table]!.person
      if (next && further !== null) return further === link.column ? `${link.table}:${link.column}:${id}` : (find(link.table, next, depth + 1) ?? `${link.table}:${link.column}:${id}`)
      return `${link.table}:${link.column}:${id}`
    }
    return `${table}:${column}:${id}`
  }
  return (table, row) => find(table, row, 0)
}

const roundDay = (day: number, step: TestDataStep): number => {
  const at = calendarDay(day)
  return dayNumber({ year: at.year, month: step === 'year' ? 1 : at.month, day: 1 })
}

export interface HarmlessResult {
  checks: TestDataChecks
  /** Nothing was found that stops it. */
  isHarmless: boolean
}

/** Changes the rows of `tables` as decided and checks them. `decisions` must have no problem (`decisionProblems`). */
export function makeHarmless(tables: readonly TableRows[], facts: readonly TestDataTableFacts[], decisions: readonly TestDataTableDecisions[], chance: MadeChance = new SecretChance()): HarmlessResult {
  const ruleAt = (t: number, c: number) => decisions[t]!.columns[c]!.rule
  const gone: Place[] = []
  for (const [t, table] of facts.entries()) for (const [c] of table.columns.entries()) if (['replace', 'remove'].includes(ruleAt(t, c))) gone.push({ table: t, column: c })

  // 1. every value that must not be seen again, before anything is changed
  const originals = new SeenValues(gone.reduce((sum, { table, column }) => sum + facts[table]!.columns[column]!.distinct, 0))
  for (const { table, column } of gone) for (const row of tables[table]!.rows) if (row[column] !== '') originals.add(sameValue(row[column]!))
  const others = valuesElsewhere(tables, facts, gone, ruleAt)

  // 2. whose dates move by how much
  const shifts = new Map<string, number>()
  const someDays = () => chance.between(SHIFT_DAYS.from, SHIFT_DAYS.to) * (chance.below(2) === 0 ? 1 : -1)
  const forAll = someDays()
  const person = personOf(tables, facts, decisions)
  const daysFor = (who: string | null) => {
    if (who === null) return forAll
    const known = shifts.get(who)
    if (known !== undefined) return known
    const days = someDays()
    shifts.set(who, days)
    return days
  }
  // dates first: whose row it is, is read from ids that are replaced afterwards
  for (const [t, table] of facts.entries()) {
    const moved = table.columns.flatMap((column, c) => (ruleAt(t, c) === 'shift' ? [{ c, format: column.format as DateFormat }] : []))
    if (moved.length === 0) continue
    for (const row of tables[t]!.rows) {
      const days = daysFor(person(t, row))
      for (const { c, format } of moved) {
        const read = readDate(row[c]!.trim(), format)
        if (read?.day == null) continue
        row[c] = writeDate(Math.min(LAST_DAY, Math.max(FIRST_DAY, read.day + days)), format, read)
      }
    }
  }
  const people = peopleOf(tables, facts, decisions, person)
  tidy(tables)

  // 3. the other columns
  for (const [t, table] of facts.entries())
    for (const [c, column] of table.columns.entries()) {
      const { rule, step } = decisions[t]!.columns[c]!
      const { rows } = tables[t]!
      if (rule === 'remove') for (const row of rows) row[c] = ''
      else if (rule === 'mix') mixUp(rows, c, chance)
      else if (rule === 'round' && typeof step === 'number') {
        const format = numberFormatOf(rows.map((row) => row[c]!))
        for (const row of rows) row[c] = roundNumber(row[c]!, format, step)
      } else if (rule === 'round') {
        const format = column.format as DateFormat
        for (const row of rows) {
          const read = readDate(row[c]!.trim(), format)
          // the time of the day says more than the day that was taken away
          if (read?.day != null) row[c] = writeDate(roundDay(read.day, step!), format, { ...read, rest: read.rest.replace(/\d/g, '0') })
        }
      }
    }
  for (const group of groupsOf(facts, decisions)) {
    const first = facts[group[0]!.table]!.columns[group[0]!.column]!
    const kind = isPersonal(first.kind) && first.kind !== 'birth_date' ? first.kind : null
    const values = function* () {
      for (const { table, column } of group) for (const row of tables[table]!.rows) yield row[column]!.trim()
    }
    const standIns = (isFirstName: boolean) =>
      new StandIns({ kind, isFirstName, kept: kind === null ? startOf(values()) : 0, originals, chance })
    // first names and surnames are both names, and no first name should stand in for a surname
    const [some, firstNames] = [standIns(false), standIns(true)]
    for (const { table, column } of group) {
      const give = kind === 'person_name' && FIRST_NAME.test(facts[table]!.columns[column]!.name) ? firstNames : some
      for (const row of tables[table]!.rows) row[column] = give.of(row[column]!.trim())
    }
    tidy(tables)
  }

  tidy(tables)

  // 4. what came out
  const checks: TestDataChecks = { found: stillFound(tables, facts, ruleAt), originals: others(), groups: smallGroups(tables, facts, decisions, people) }
  return { checks, isHarmless: checks.found.length === 0 && checks.originals.length === 0 }
}

/** The filled values of a column change places; where nothing stood, nothing stands. */
function mixUp(rows: string[][], column: number, chance: MadeChance): void {
  const filled = rows.filter((row) => row[column] !== '')
  for (let i = filled.length - 1; i > 0; i--) {
    const j = chance.below(i + 1)
    const [a, b] = [filled[i]!, filled[j]!]
    ;[a[column], b[column]] = [b[column]!, a[column]!]
  }
}

// ── the checks ──────────────────────────────────────────────────────────────

type RuleAt = (table: number, column: number) => TestDataTableDecisions['columns'][number]['rule']

/** Characters of a column that the finder reads at once. */
const READ_AT_ONCE = 1_000_000

function stillFound(tables: readonly TableRows[], facts: readonly TestDataTableFacts[], ruleAt: RuleAt): TestDataChecks['found'] {
  const out: TestDataChecks['found'] = []
  for (const [t, table] of tables.entries()) {
    const looked = (c: number) => !['replace', 'remove'].includes(ruleAt(t, c))
    // a date of birth that was moved or rounded is meant to look like one
    const isMeant = (c: number, kind: PersonalDataKind) => kind === 'birth_date' && ['shift', 'round'].includes(ruleAt(t, c))
    const judged = judgeTable(cellTable(table))
    const said = new Set<number>()
    for (const { column, kind, matching, filled } of judged.columns) {
      if (!looked(column) || isMeant(column, kind)) continue
      said.add(column)
      out.push({ table: t, column, kind, count: matching || filled })
    }
    for (const [c, column] of facts[t]!.columns.entries()) {
      if (!looked(c) || said.has(c)) continue
      // what the columns were found to hold at the start: names alone in a table, which the judge of a file does not count
      if (isPersonal(column.kind) && !isMeant(c, column.kind)) {
        out.push({ table: t, column: c, kind: column.kind, count: column.filled })
        continue
      }
      if (column.kind === 'number' || column.kind === 'date' || column.kind === 'empty') continue
      const counts = new Map<PersonalDataKind, number>()
      for (const text of texts(table.rows, c))
        for (const hit of findInText(text)) if (!isMeant(c, hit.kind) && !(hit.kind === 'card' && judged.codes.includes(c))) counts.set(hit.kind, (counts.get(hit.kind) ?? 0) + 1)
      for (const [kind, count] of counts) out.push({ table: t, column: c, kind, count })
    }
  }
  return out.slice(0, 1_000)
}

/** The cells of a column, a line each, in pieces. */
function* texts(rows: readonly string[][], column: number): Generator<string> {
  let part: string[] = []
  let chars = 0
  for (const row of rows) {
    const cell = row[column]!
    if (cell === '') continue
    part.push(cell.replaceAll('\n', ' '))
    chars += cell.length
    if (chars < READ_AT_ONCE) continue
    yield part.join('\n')
    part = []
    chars = 0
  }
  if (part.length > 0) yield part.join('\n')
}

/** Words of a name or a number that are looked for together inside a text. */
const WORDS = 5
/** A value that says who or what it is about: `Berlin` and `17` stand in any table, `Anna Schmidt` and `K-204417` do not. */
const isTelling = (value: string) => value.length >= 6 && /[\d@ ]/.test(value) && !/^[\d.,:/ -]{0,7}$/.test(value)
const bare = (word: string) => word.replace(/^[^\p{L}\p{N}+@]+|[^\p{L}\p{N}]+$/gu, '')

/** All that a cell says: itself, and in a text each one to five of its words in a row. */
function* sayings(cell: string): Generator<string> {
  const value = sameValue(cell)
  yield value
  if (!/\s/.test(value)) return
  const parts = value.split(/\s+/).map(bare)
  for (let from = 0; from < parts.length; from++) {
    let said = ''
    for (let n = 0; n < WORDS && from + n < parts.length; n++) {
      said = n === 0 ? parts[from]! : `${said} ${parts[from + n]}`
      yield said
    }
  }
}

/**
 * Looks, before anything is changed, for the values of the columns that go in those that stay. The answer is worked out from the
 * rows as they are now, so it counts what a mix or a kept column would carry through.
 */
function valuesElsewhere(tables: readonly TableRows[], facts: readonly TestDataTableFacts[], gone: readonly Place[], ruleAt: RuleAt): () => TestDataChecks['originals'] {
  const out = new Map<string, TestDataChecks['originals'][number]>()
  const staying = facts.flatMap((table, t) =>
    table.columns.flatMap((column, c) => (['keep', 'mix'].includes(ruleAt(t, c)) && !['number', 'date', 'empty'].includes(column.kind) ? [{ table: t, column: c }] : [])),
  )
  if (staying.length > 0 && gone.length > 0) {
    const seen = new SeenValues(staying.reduce((sum, { table, column }) => sum + facts[table]!.columns[column]!.distinct * 4, 0))
    for (const { table, column } of staying) for (const row of tables[table]!.rows) for (const said of sayings(row[column]!)) if (isTelling(said)) seen.add(said)
    // the few that may be in both, and then for certain
    const from = new Map<string, Place>()
    for (const at of gone) {
      if (['date', 'birth_date', 'number', 'list', 'empty'].includes(facts[at.table]!.columns[at.column]!.kind)) continue
      for (const row of tables[at.table]!.rows) {
        const value = sameValue(row[at.column]!)
        if (isTelling(value) && seen.has(value) && !from.has(value)) from.set(value, at)
      }
    }
    if (from.size > 0)
      for (const { table, column } of staying)
        for (const row of tables[table]!.rows)
          for (const said of sayings(row[column]!)) {
            const at = from.get(said)
            if (!at) continue
            const key = `${table}:${column}:${at.table}:${at.column}`
            const known = out.get(key)
            if (known) known.count += 1
            else out.set(key, { table, column, from: at, count: 1 })
            break
          }
  }
  return () => [...out.values()].slice(0, 1_000)
}

/** For each table the person of each row, when it says whose rows they are and small groups are looked for; read before the ids change. */
function peopleOf(tables: readonly TableRows[], facts: readonly TestDataTableFacts[], decisions: readonly TestDataTableDecisions[], person: (table: number, row: readonly string[]) => string | null): Array<Array<string | null> | null> {
  return facts.map((_, t) => (decisions[t]!.person !== null && decisions[t]!.columns.some((c) => c.known) ? tables[t]!.rows.map((row) => person(t, row)) : null))
}

function smallGroups(tables: readonly TableRows[], facts: readonly TestDataTableFacts[], decisions: readonly TestDataTableDecisions[], people: ReadonlyArray<ReadonlyArray<string | null> | null>): TestDataChecks['groups'] {
  const out: TestDataChecks['groups'] = []
  for (const [t, { rows }] of tables.entries()) {
    // a replaced value says nothing about anybody, a date that moved is not the one that others know, and a mixed one stands in another row
    const columns = facts[t]!.columns.flatMap((_, c) => (decisions[t]!.columns[c]!.known && ['keep', 'round'].includes(decisions[t]!.columns[c]!.rule) ? [c] : []))
    if (columns.length === 0) continue
    const who = people[t]
    const groups = new Map<string, { row: string[]; count: number; people: Set<string> | null }>()
    for (const [i, row] of rows.entries()) {
      const key = JSON.stringify(columns.map((c) => row[c]))
      let group = groups.get(key)
      if (!group) groups.set(key, (group = { row, count: 0, people: who ? new Set() : null }))
      if (!group.people) group.count += 1
      else if (group.people.size < TEST_DATA_LIMITS.smallGroup) group.people.add(who![i] ?? `row ${i}`)
    }
    const small = [...groups.values()].map((g) => ({ row: g.row, count: g.people ? g.people.size : g.count })).filter((g) => g.count < TEST_DATA_LIMITS.smallGroup)
    if (small.length === 0) continue
    small.sort((a, b) => a.count - b.count)
    out.push({
      table: t,
      columns,
      counts: who ? 'people' : 'rows',
      groups: small.length,
      size: small.reduce((sum, g) => sum + g.count, 0),
      listed: small.slice(0, TEST_DATA_LIMITS.groupsListed).map(({ row, count }) => ({ values: columns.map((c) => row[c]!.slice(0, 200)), count })),
    })
  }
  return out
}

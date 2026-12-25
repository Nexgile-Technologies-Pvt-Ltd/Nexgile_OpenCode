import { checkMap, databasesOf, withResults, type Looks } from '@nexgile/agent-ontology/checks'
import { keyOf, reviewRank, type CheckResult, type MapEntry } from '@nexgile/agent-ontology/entry'
import { bytesOfDraft } from '@nexgile/agent-spec/files'
import { LARGEST_PAST_FILE, readPastFile, type PastFile } from '@nexgile/agent-spec/make-tests'
import { digestOf, pathOf } from '../../map/state.ts'
import type { Command, Result, Surroundings } from '../command.ts'
import { aboutAccount, databaseFrom } from '../database.ts'
import { CommandError, EXIT, wrongUse } from '../exit.ts'
import { entryIn, readMapFolder, today } from '../map-folder.ts'
import { readNamed } from '../named-file.ts'
import { compareText, count } from '../text.ts'

const BY = { kind: 'program', name: 'nexgile-agents map check' } as const

/** A short work says nothing before its end. */
const TELL_MS = 5_000

type Outcome = CheckResult['outcome']
const SAYS: Record<Outcome, string> = { passed: 'passed', failed: 'failed', not_run: 'not known' }
const outcomeOf = (results: readonly CheckResult[]): Outcome => (['failed', 'not_run'] as const).find((one) => results.some(({ outcome }) => outcome === one)) ?? 'passed'

function casesIn(word: string, around: Surroundings): PastFile {
  const { bytes, name } = readNamed(word, around, 'a table of past cases, as CSV or JSON', LARGEST_PAST_FILE)
  const read = readPastFile(bytes)
  if (read.file === null) throw new CommandError(EXIT.problem, 'wrong_file', `${name}: ${read.message}`)
  return read.file
}

export const mapCheck: Command = {
  name: 'map check',
  summary: 'Check the business map against real data, before a person reads it',
  words: '[folder]',
  options: {
    'from-sql': { value: '<variable>', says: 'For objects and links: the name of the variable with the address of their database, PostgreSQL or SQL Server.' },
    name: { value: '<name>', says: 'What the entries call this database, as in "map draft". Without it, the name of the database.' },
    cases: { value: '<file>', says: 'For rules: settled cases of the past, as CSV or JSON. A column belongs to a field when it has its name.' },
    entry: { value: '<entry>', many: true, says: 'Only this one, such as link/customer-of-order, or the path of its file.' },
    'without-examples': { says: 'Write no key and no value of a row, only how many there are.' },
  },
  more: 'Nothing in the database changes. What was found stands in .nexgile-map.json, with the keys of a few rows but no personal data. A draft for\nwhich every check has passed gets the state "tested", and still needs its approval. What cannot be checked stays a draft. The list has the\norder of a review: what can do the most harm comes first. Each check is explained in docs/agents/map-checks.md.',
  examples: [
    { line: 'nexgile-agents map check shop --from-sql ORDERS_DATABASE_URL', says: 'Is each key a key, and does each link find its other side?' },
    { line: 'nexgile-agents map check shop --cases refunds-2026.csv', says: 'What do the rules say to the cases of last year, and what did people decide?' },
  ],
  exits: { 0: 'Nothing speaks against an entry. Some may be not known.', 1: 'A check has failed, or a file cannot be read.', 2: 'Wrong use, or a file, a folder, a variable or an entry that is not there.', 3: 'The database does not let this account in.', 4: 'The database cannot be reached.' },
  async run({ words, options, lists, switches }, around): Promise<Result> {
    const { 'from-sql': variable, name, cases: file } = options
    if (variable === undefined && file === undefined) throw wrongUse('Say what to check with: --from-sql <variable> for objects and links, --cases <file> for rules, or both.')
    if (name !== undefined && variable === undefined) throw wrongUse('--name belongs to --from-sql.')
    const wanted = lists.entry?.map(entryIn)
    const database = variable === undefined ? null : databaseFrom(variable, name, around)
    const cases = file === undefined ? undefined : casesIn(file, around)
    const at = new Date().toISOString()
    const read = await readMapFolder(words[0], around, at)
    if (!read.ok) return { exit: EXIT.problem, json: {}, findings: read.findings }
    const { map } = read.folder.disk

    const known = new Set(map.entries.map(keyOf))
    for (const key of wanted ?? []) if (!known.has(key)) throw wrongUse(`There is no ${key} in the package.`)
    const inside = new Map(map.entries.filter(({ kind }) => kind === 'object').map(({ content }) => [content.id, databasesOf(content)]))
    // a link lies where its objects do, also one that a person wrote
    const placesOf = ({ kind, content }: MapEntry): string[] => (kind === 'link' ? [content.from, content.to].flatMap((side) => inside.get((side as { object?: string } | undefined)?.object ?? '') ?? []) : databasesOf(content))
    const isPossible = (entry: MapEntry): boolean => (entry.kind === 'rule' ? cases !== undefined : database !== null && (entry.kind === 'object' || entry.kind === 'link') && placesOf(entry).includes(database.name))
    const possible = map.entries.filter(isPossible)
    if (database && !possible.some(({ kind }) => kind !== 'rule')) {
      const names = [...new Set(map.entries.flatMap(placesOf))].sort(compareText)
      throw wrongUse(`No object and no link of this map is from "${database.name}". ${names.length === 0 ? 'None names a database: "map draft --from-sql" makes them.' : `Say with --name which one it is: ${names.join(', ')}.`}`)
    }
    if (cases && !possible.some(({ kind }) => kind === 'rule')) throw wrongUse('--cases is for rules, and this map has none.')
    const chosen = new Set(wanted ? possible.filter((entry) => wanted.includes(keyOf(entry))) : possible)
    const left = (wanted ?? []).filter((key) => ![...chosen].some((entry) => keyOf(entry) === key))
    if (left.length > 0) throw wrongUse(`${left.join(', ')} cannot be checked with this: a database is for objects and links, --cases is for rules, and reads and actions are checked in a Runtime.`)

    let told = Date.now()
    const report = (done: number, all: number) => {
      if (Date.now() - told < TELL_MS || done === all) return
      told = Date.now()
      around.tell?.(`${done} of ${count(all, 'entry', 'entries')} checked.`)
    }
    const look = (databases: Parameters<typeof checkMap>[0]['databases']): Promise<Looks> =>
      checkMap({ map, databases, today: today(), only: (entry) => chosen.has(entry), examples: !switches.has('without-examples'), report, ...(cases ? { cases } : {}) })
    const [looks, rights] = database ? await database.use(async (opened) => [await look(new Map([[database.name, opened]])), await aboutAccount(opened)] as const) : [await look(new Map()), []]

    // that can take minutes. A file that somebody has changed meanwhile keeps what they wrote, and its entry gets no result
    const again = await readMapFolder(words[0], around, at)
    if (!again.ok) return { exit: EXIT.problem, json: {}, findings: again.findings, notes: ['A file was changed while the map was checked, and it cannot be read now. Nothing was written.'] }
    const { folder } = again
    const before = new Map(folder.disk.map.entries.map((entry) => [keyOf(entry), entry]))
    const next = await withResults(folder.disk.map, looks, BY, at)
    const [files, written] = [new Map<string, Uint8Array>(), { ...folder.disk.written }]
    for (const entry of next.entries) {
      if (entry.state === before.get(keyOf(entry))!.state) continue
      const path = pathOf(entry.kind, entry.content.id)
      // the file as its author wrote it, and only the state is another
      const bytes = bytesOfDraft(path, { ...entry.content, state: entry.state }, folder.files.get(path))
      files.set(path, bytes)
      written[keyOf(entry)] = await digestOf(bytes)
    }
    const changed = await folder.write(files, { ...folder.disk, map: next, written })

    const checked = next.entries.filter((entry) => looks.has(keyOf(entry)) && entry !== before.get(keyOf(entry)))
    const found = checked.sort((a, b) => reviewRank(a) - reviewRank(b) || compareText(a.content.title, b.content.title)).map((entry) => {
      const { object, link, rule } = looks.get(keyOf(entry))!
      const results = entry.checks!.results
      return { entry: keyOf(entry), title: entry.content.title, file: folder.show(pathOf(entry.kind, entry.content.id)), outcome: outcomeOf(results), state: entry.state, results, ...(object ? { object } : {}), ...(link ? { link } : {}), ...(rule ? { rule } : {}) }
    })
    const number = (outcome: Outcome) => found.filter((one) => one.outcome === outcome).length
    const [good, bad, open] = [number('passed'), number('failed'), number('not_run')]
    return {
      exit: bad > 0 ? EXIT.problem : EXIT.ok,
      json: { written: changed.map(folder.show), passed: good, failed: bad, not_known: open, entries: found },
      lines: found.flatMap(({ file: place, title, outcome, results }) => {
        const says = results.filter((one) => one.outcome !== 'passed' || one.note !== undefined)
        return says.length === 0 ? [] : [`${place} ${SAYS[outcome]} ${title}`, ...says.map((one) => `    ${one.name}${one.outcome === 'passed' ? '' : `, ${SAYS[one.outcome]}`}: ${one.note ?? 'nobody knows why.'}`)]
      }),
      notes: [
        `${count(found.length, 'entry', 'entries')} checked: ${good} passed, ${bad} failed, ${open} not known.`,
        ...(open > 0 ? ['What is not known is not tested. It stays a draft.'] : []),
        ...(checked.length < looks.size ? [`${count(looks.size - checked.length, 'entry was', 'entries were')} changed meanwhile. Check ${looks.size - checked.length === 1 ? 'it' : 'them'} again.`] : []),
        ...rights,
      ],
    }
  },
}

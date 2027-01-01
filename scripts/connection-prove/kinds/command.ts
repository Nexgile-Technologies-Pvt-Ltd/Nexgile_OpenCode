/**
 * `bun run connection:prove database|index|model|cloud-check <system>` (RDY-4, docs/agents/check-a-connection.md): the same check for what is no ready
 * connection. It has the rules of RDY-3: it asks for secrets itself, takes away what it has made, also after an end without a word, and its report holds
 * nothing of the account.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { countsOf, KIND_WORDS, type ProofKind, type ProofReport, type ProofSaid, proofText, sayApart, sayFacts, sayStep, sayWhyNot, type StepResult, triedBy, type Tried, withTried } from '../../../packages/agent-runtime/src/proof/index.ts'
import type { Fetch } from '../../../packages/agent-runtime/src/http/index.ts'
import type { Made } from '@nexgile/agent-connectors/proof'
import { sayLength, sayMs } from '@nexgile/agent-connectors/proof'
import { CannotSignIn } from '../cannot-sign-in.ts'
import type { Journals } from '../journal.ts'
import { freeName, sayLeft, shownAs, stopper, things } from '../screen.ts'
import type { Terminal } from '../terminal.ts'
import { isApp } from '../../../packages/agent-runtime/src/connectors/sql/settings.ts'
import { DATABASES, prepareDatabase, scriptFor, titleOfDatabase } from './databases.ts'
import { INDEXES, prepareIndex, titleOfIndex } from './indexes.ts'
import { CLOUD_CHECKS, prepareCloudCheck, titleOfCheck } from './cloud-checks.ts'
import { prepareMadeUp } from './made-up.ts'
import { MODELS, prepareModel, titleOfModel } from './models.ts'
import type { Asked, Prepared } from './prepared.ts'
import { GUIDE, withTable } from './table.ts'

const KINDS: { readonly [Kind in ProofKind]: { all: readonly string[]; titleOf(system: string): string; prepare(asked: Asked): Promise<Prepared> } } = {
  database: { all: DATABASES, titleOf: (system) => titleOfDatabase(system as never), prepare: prepareDatabase },
  index: { all: INDEXES, titleOf: (system) => titleOfIndex(system as never), prepare: prepareIndex },
  model: { all: MODELS, titleOf: (system) => titleOfModel(system as never), prepare: prepareModel },
  'cloud-check': { all: CLOUD_CHECKS, titleOf: (system) => titleOfCheck(system as never), prepare: prepareCloudCheck },
}
export const isKind = (word: string | undefined): word is ProofKind => word !== undefined && Object.hasOwn(KINDS, word)
/** Every system of a kind, for the guide and for the tests of the examples. */
export const systemsOf = (kind: ProofKind): readonly string[] => KINDS[kind].all

export const USAGE_OF_KINDS = `Checks a database, an index, a model or a service that looks at texts.

  bun run connection:prove <kind>             the systems of a kind: ${Object.keys(KINDS).join(', ')}
  bun run connection:prove <kind> <system>    the check
      --settings <file>     the settings of the connection, as they stand in the settings file of the Runtime
      --made-up             no account: our copy of the service, or the program itself where there is no copy
      --program             no account: the program itself in a container, for which Docker has to run
      --reads-only          nothing is made there, and of a model nothing is asked that costs more
      --clean-up            only takes away what an earlier check has left
      --setup <file>        of a database: the settings of a second login, which may make a schema. It is used for this check alone
      --schema <name>       of a database: a schema with the tables of the check that an administrator has made
      --script              of a database: writes what an administrator runs to make this schema, and to take it away
      --reader <name>       of a database: the account of the connection as the database calls it, when the settings do not say it
      --numbers <count>     of an index: how many numbers the vectors of your model have, 1024 without it
      --found <text>        of a check of texts: a text of yours that it has to find. Several times, for several texts
      --passes <text>       of a check of texts: a text of yours that has to go on
      --certificate <file>  the certificate of the company, when a proxy stands between (PEM)`

export interface KindParts {
  terminal: Terminal
  network(certificate: string | undefined): Promise<{ fetch: Fetch }>
  journals(folder: string): Journals
  root: string
}

export async function proveKind(kind: ProofKind, args: readonly string[], { terminal, network, journals: journalsIn, root }: KindParts): Promise<number> {
  let parsed
  try {
    const [text, yes, many] = [{ type: 'string' }, { type: 'boolean', default: false }, { type: 'string', multiple: true, default: [] as string[] }] as const
    parsed = parseArgs({
      args: [...args], allowPositionals: true,
      options: {
        settings: text, setup: text, schema: text, reader: text, numbers: text, certificate: text, found: { ...many, default: [] }, passes: { ...many, default: [] }, 'made-up': yes, program: yes, 'reads-only': yes, 'clean-up': yes, script: yes, help: yes,
        folder: { type: 'string', default: 'infra/.data/connection-prove' }, repository: { type: 'string', default: '.' },
      },
    })
  } catch (error) {
    terminal.say(`${(error as Error).message}\n\n${USAGE_OF_KINDS}`)
    return 2
  }
  const { values, positionals: [system, ...others] } = parsed
  const { all, titleOf, prepare } = KINDS[kind]
  if (values.help || others.length > 0) {
    terminal.say(USAGE_OF_KINDS)
    return values.help ? 0 : 2
  }
  if (system === undefined || !all.includes(system)) {
    if (system !== undefined) terminal.say(`There is no ${KIND_WORDS[kind]} "${system}".\n`)
    terminal.say(`These can be checked as "${kind}":\n`)
    for (const one of all) terminal.say(`  ${one.padEnd(24)}${titleOf(one)}`)
    terminal.say(`\n${USAGE_OF_KINDS}`)
    return system === undefined ? 0 : 2
  }
  const folder = resolve(root, values.folder)
  const repository = resolve(root, values.repository)
  if (values.script) return writeScript(kind, system, { settings: values.settings, reader: values.reader, schema: values.schema }, folder, terminal)

  const { fetch } = await network(values.certificate)
  const isMadeUp = values['made-up'] || values.program
  const prepared = isMadeUp ? await prepareMadeUp(kind, system, values.program) : await prepare({ system, terminal, fetch, options: values as Asked['options'] })
  try {
    return await run(kind, prepared, { isMadeUp, isCleanUp: values['clean-up'], folder, repository, terminal, journals: journalsIn(join(folder, 'journal')) })
  } finally {
    await prepared.close()
  }
}

interface RunParts { isMadeUp: boolean; isCleanUp: boolean; folder: string; repository: string; terminal: Terminal; journals: Journals }
async function run(kind: ProofKind, prepared: Prepared, { isMadeUp, isCleanUp, folder, repository, terminal, journals }: RunParts): Promise<number> {
  const { system, title, place } = prepared
  const called = `${kind}-${system}`
  // a made-up copy ends with its check, and what lay in it
  const old = isMadeUp ? [] : journals.leftOf(called)
  const ours = old.filter((one) => one.account.id === place.id)
  for (const one of old.filter((one) => one.account.id !== place.id)) terminal.say(`An earlier check has left ${things(one.made.length)} in "${one.account.name}". Name the settings for that place with "--clean-up", and it is taken away.`)
  if (isCleanUp && (ours.length === 0 || !prepared.clear)) {
    terminal.say(`"${shownAs(place.name)}" of ${title} has nothing of an earlier check.`)
    return 0
  }
  if (!isMadeUp) {
    terminal.say(`\nThis is "${shownAs(place.name)}" of ${title}.`)
    if (!isCleanUp) for (const line of prepared.says) terminal.say(line)
    if (!(await agreed(terminal, prepared, isCleanUp))) return 2
  }

  const stop = stopper(terminal, `${kind} ${system}`)
  try {
    const left: string[] = []
    for (const kept of ours) {
      terminal.say(`An earlier check has left ${things(kept.made.length)} here. ${prepared.clear ? 'That goes first.' : 'Only a login that may make something there can take it away.'}`)
      const stays = prepared.clear ? await prepared.clear(kept.made.map(({ name }) => name), stop.signal) : kept.made.map(({ name }) => name)
      if (stays.length === 0) journals.forget(kept)
      left.push(...stays)
    }
    if (isCleanUp || stop.signal.aborted) return sayLeft(terminal, left.map(asLeft)) ? 1 : 0

    const journal = isMadeUp ? null : journals.begin({ system: called, account: place, settings: {} })
    const proof = prepared.begin({
      signal: stop.signal, tell: screenOf(terminal, kind),
      journal: async (names) => {
        stop.made = names.map(asMade)
        await journal?.write(names.map(asMade))
      },
    })
    terminal.say('\nIt begins. Ctrl+C stops it, and what it has made is taken away.\n')
    const report = await proof.run()
    if (report.left.length === 0) journal?.end()
    return end(kind, report, prepared.with, { left: [...left, ...report.left], folder, repository, terminal })
  } finally {
    stop.end()
  }
}

/** Who types the name has read where it is. What only reads needs one word. */
async function agreed(terminal: Terminal, { place, makes }: Prepared, isCleanUp: boolean): Promise<boolean> {
  const name = shownAs(place.name)
  const isAgreed = makes && !isCleanUp ? (await terminal.ask(`Is that the right place? Then type its name, ${name}:`)) === name : await terminal.yes('Is that the right place?')
  if (!isAgreed) terminal.say('So it does not begin. Nothing was changed.')
  return isAgreed
}

const asMade = (name: string): Made => ({ action: 'the check', name, at: name, input: {}, output: null, isDone: true, asked: '', attemptId: '', key: null, memory: null })
const asLeft = (name: string) => ({ action: 'the check', name, at: name, isForGood: false })

const MOST_WORDS = 500
const SIGNS: Readonly<Record<StepResult['state'], string>> = { works: '✓', refused: '–', differs: '≠', not_tried: '·' }
function screenOf(terminal: Terminal, kind: ProofKind): (said: ProofSaid) => void {
  return (said) => {
    if (said.kind === 'begins') return terminal.now(`  … ${sayStep(kind, said)}`)
    if (said.kind === 'waits') return terminal.now(`  … ${said.why === 'busy' ? 'it takes no more calls for now' : 'it does not answer'}, once more in ${sayMs(said.ms)}`)
    const { result, words } = said
    const { state, facts, ms } = result
    const about = state === 'differs' ? result.differs.map(sayApart).join('; ') : state === 'works' ? [sayFacts(facts), ms === null ? '' : sayMs(ms)].filter((one) => one !== '').join(', ') : sayWhyNot(result)
    terminal.say(`  ${SIGNS[state]} ${sayStep(kind, result)}${about === '' ? '' : `: ${about}`}`)
    if (words) terminal.say(`      ${words.slice(0, MOST_WORDS)}`)
  }
}

interface End { left: readonly string[]; folder: string; repository: string; terminal: Terminal }
function end(kind: ProofKind, report: ProofReport, how: Prepared['with'], { left, folder, repository, terminal }: End): number {
  const counts = countsOf(report.results)
  terminal.say(`\n${counts.works} work, ${counts.refused} refused, ${counts.differs} not as they should be, ${counts.not_tried} not tried. It took ${sayLength(report.ms)}.`)
  terminal.say(report.made === 0 ? 'It made nothing.' : `It made ${things(report.made)} and took ${report.takenAway} away again.`)
  const isLeft = sayLeft(terminal, left.map(asLeft))
  mkdirSync(folder, { recursive: true })
  const file = freeName(folder, `${kind}-${report.system}-${report.day}`, '.md')
  writeFileSync(file, proofText(report, how))
  terminal.say(`\nThe report holds nothing of yours and can go into an issue: ${file}`)
  if (report.isStopped) return 130
  const tried = isLeft ? null : triedBy(report, how)
  if (tried) writeTried(tried, repository, terminal)
  // also when the sign-in ended or the system was away: nobody knows then how it is
  return tried ? 0 : 1
}

/** Into the list of what was tried, and into the table of the guide that is made of it. */
function writeTried(tried: Tried, repository: string, terminal: Terminal): void {
  const list = join(repository, 'packages/agent-runtime/src/proof/tried.json')
  if (!existsSync(list)) return
  const all = withTried(JSON.parse(readFileSync(list, 'utf8')) as Tried[], tried)
  writeFileSync(list, `${JSON.stringify(all, null, 2)}\n`)
  const guide = join(repository, GUIDE)
  if (existsSync(guide)) writeFileSync(guide, withTable(readFileSync(guide, 'utf8'), all))
  terminal.say(`That it was tried stands in ${list} and in the table of the guide now. Look at both, and commit them.`)
}

function writeScript(kind: ProofKind, system: string, given: Pick<Asked['options'], 'settings' | 'reader' | 'schema'>, folder: string, terminal: Terminal): number {
  if (kind === 'database' && isApp(system)) throw new CannotSignIn('Nothing is ever made there, so there is no script. Name an object whose records the check may read with "--schema".')
  if (kind !== 'database' || system === 'mongodb' || system === 'dynamodb') throw new CannotSignIn('Only a database with SQL has a script. For the others, name a second login with "--setup".')
  const { name, make, drop } = scriptFor(system, given)
  const text = (all: readonly string[]) => `${all.map((one) => `${one.trimEnd().replace(/;$/, '')};`).join('\n\n')}\n`
  mkdirSync(folder, { recursive: true })
  const [first, last] = [`make-${name}.sql`, `drop-${name}.sql`].map((one) => join(folder, one)) as [string, string]
  writeFileSync(first, text(make))
  writeFileSync(last, text(drop))
  terminal.say(`An administrator of the database runs ${first}.\nThen: bun run connection:prove database ${system} --settings ${given.settings} --schema ${name}\nAnd at the end, the administrator runs ${last}.`)
  return 0
}

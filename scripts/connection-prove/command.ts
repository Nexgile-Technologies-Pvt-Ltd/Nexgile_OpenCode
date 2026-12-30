/**
 * `bun run connection:prove <system>`: checks a ready connection with a real account that is there for tests (RDY-3, docs/agents/check-a-connection.md).
 *
 * It signs in, says whose account it is, and begins only when somebody types the name of that account. Then it tries each thing that reads, each change on
 * something that it has made itself, and each start, and takes everything away again. What it made and still stands lies in a journal on this disk, so
 * that the next start takes it away when this one ends without a word.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { APPS } from '@nexgile/agent-connectors/all'
import { Check, type Checked, copyOf, type CheckReport, countsOf, type LeftBehind, type Made, reportText, type Said, sayDifference, sayLength, sayMs, sayWhy, testText, versionOf } from '@nexgile/agent-connectors/proof'
import { COPY_RECORDS } from '@nexgile/agent-connectors/proof/copies'
import { ROUNDS } from '@nexgile/agent-connectors/proof/rounds'
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { networkSettings, openNetwork } from '../../packages/agent-runtime/src/http/index.ts'
import { CannotSignIn } from './cannot-sign-in.ts'
import { connectorDoors } from './doors.ts'
import { Journals, type Kept } from './journal.ts'
import { type SignedIn, signIn, type WayName, WAYS, waysFor } from './sign-in.ts'
import { NobodyThere, openTerminal, plainly, type Terminal } from './terminal.ts'
import { withTried } from './tried.ts'

const ROOT = resolve(import.meta.dirname, '../..')
const USAGE = `Checks a ready connection with a real account that is there for tests.

  bun run connection:prove                 the systems that can be checked
  bun run connection:prove <system>        the whole round
      --with <way>          how it signs in: ${Object.keys(WAYS).join(', ')}. Without it, the command asks
      --reads-only          only what reads. Nothing is changed over there
      --clean-up            only takes away what an earlier check has left
      --redirect <address>  for a sign-in in the browser: the address to which the service sends people back
      --certificate <file>  the certificate of the company, when a proxy stands between (PEM)
      --made-up <address>   a made-up copy of the system in place of the real one, to try this command

It asks for keys and secrets itself, and never takes one as an argument.`

/** 0: everything is as it should be. 1: something differs, or something is left. 2: it did not begin. 130: somebody stopped it. */
export async function main(args: readonly string[]): Promise<number> {
  const terminal = openTerminal()
  try {
    return await prove(args, terminal)
  } catch (error) {
    if (error instanceof NobodyThere) {
      terminal.say()
      terminal.say('Stopped. Nothing was changed over there.')
      return 130
    }
    if (error instanceof CannotSignIn) {
      terminal.say(error.message)
      return 2
    }
    throw error
  } finally {
    terminal.close()
  }
}

async function prove(args: readonly string[], terminal: Terminal): Promise<number> {
  let parsed
  try {
    parsed = parseArgs({
      args: [...args], allowPositionals: true,
      options: { with: { type: 'string' }, 'reads-only': { type: 'boolean', default: false }, 'clean-up': { type: 'boolean', default: false }, redirect: { type: 'string', default: 'http://localhost:4177/signed-in' }, certificate: { type: 'string' }, 'made-up': { type: 'string' }, folder: { type: 'string', default: 'infra/.data/connection-prove' }, repository: { type: 'string', default: '.' }, help: { type: 'boolean', short: 'h', default: false } },
    })
  } catch (error) {
    terminal.say(`${(error as Error).message}\n\n${USAGE}`)
    return 2
  }
  const { values, positionals: [system, ...others] } = parsed
  if (values.help || others.length > 0) {
    terminal.say(USAGE)
    return values.help ? 0 : 2
  }
  if (system === undefined || !Object.hasOwn(APPS, system) || !Object.hasOwn(ROUNDS, system)) {
    if (system !== undefined) terminal.say(`The catalogue has no system "${system}".\n`)
    terminal.say('These systems can be checked:\n')
    for (const id of Object.keys(ROUNDS).sort()) terminal.say(`  ${id.padEnd(24)}${APPS[id]!.name}: ${waysFor(APPS[id]!).join(', ')}`)
    terminal.say(`\n${USAGE}`)
    return system === undefined ? 0 : 2
  }
  if (values.with !== undefined && !Object.hasOwn(WAYS, values.with)) throw new CannotSignIn(`There is no way "${values.with}". There is: ${Object.keys(WAYS).join(', ')}.`)

  const app = APPS[system]!
  const round = await ROUNDS[system]!()
  const folder = resolve(ROOT, values.folder)
  const journals = new Journals(join(folder, 'journal'))
  const { fetch } = await openNetwork({ settings: networkSettings.parse(values.certificate === undefined ? {} : { certificates: [resolve(values.certificate)] }), secret: () => Promise.reject(new Error('there is no such secret')), readFile: async (path) => readFileSync(path, 'utf8') })

  const signed = await signIn({ app, terminal, fetch, way: values.with as WayName | undefined, madeUp: values['made-up'], redirect: values.redirect, mailbox: round.asks?.mailbox })
  const doors = connectorDoors({ connectionOf: signed.connectionOf, fetch })
  const nothing = { write: async () => {} }
  const account = await new Check({ app, round, copy: null, doors, number: 0, may: { changes: false, lasts: false }, journal: nothing }).account()
  if (!account.ok) throw new CannotSignIn(account.message)

  // what an earlier check has made goes first: it lies in the same account
  const old = journals.leftOf(system)
  const ours = old.filter((one) => one.account.id === account.id)
  for (const one of old.filter((one) => one.account.id !== account.id)) terminal.say(`An earlier check has left ${things(one.made.length)} in the account "${one.account.name}". Sign in with that account to take ${one.made.length === 1 ? 'it' : 'them'} away.`)
  if (values['clean-up'] && ours.length === 0) {
    terminal.say(`The account "${account.name}" of ${app.name} has nothing of an earlier check.`)
    return 0
  }

  terminal.say(`\nThis account of ${app.name} is "${shownAs(account.name)}".`)
  if (!values['reads-only'] && !values['clean-up']) terminal.say(`The check makes things in it, changes them, and takes them away again. Each of them is called "Nexgile check" with a number.\nTake an account that is there for tests, and never one with which people work.`)
  const typed = await terminal.ask('Is it there for tests? Then type its name:')
  if (typed !== shownAs(account.name)) {
    terminal.say(`That is not its name, so the check does not begin. Nothing was changed.`)
    return 2
  }

  const stop = stopper(terminal, system)
  try {
    const given = values['clean-up'] ? {} : await givenOf(terminal, round.asks ?? {}, signed, values['reads-only'])
    const lasts = !values['reads-only'] && !values['clean-up'] && round.lasts !== undefined && (await terminal.yes(`Nobody can take away again what these make: ${round.lasts.join(', ')}. May the check do them?`))
    let left: LeftBehind[] = []
    for (const kept of ours) left.push(...(await takenAway(kept, { app, round, doors, journals, terminal, stop })))
    if (values['clean-up'] || stop.signal.aborted) return sayLeft(terminal, left) ? 1 : 0

    const journal = journals.begin({ system, account: { id: account.id, name: account.name }, settings: signed.settings })
    const shown = progress(terminal)
    const check = new Check({
      app, round, doors, copy: copyOf(await COPY_RECORDS[system]!()), number: journal.number, may: { changes: !values['reads-only'], lasts }, given, signal: stop.signal, tell: shown.tell,
      journal: { write: async (made) => { stop.made = made; await journal.write(made) } },
      person: ({ words, link }) => terminal.yes(`${words.en}${link === undefined ? '' : `\n  ${link}\n`} Will you do it now?`).catch(() => { stop.now(); return false }),
    })
    terminal.say(`\nIt begins, as "${check.mark}". Ctrl+C stops it, and what it has made is taken away.\n`)
    const report = await check.run(account, { isProgram: signed.isProgram, settings: signed.fields })
    // what could not be taken away stays in the journal, unless nobody can do it: then the next check tries once more
    if (report.left.every(({ isForGood }) => isForGood)) journal.end()
    left = [...left, ...report.left]
    return end({ repository: resolve(ROOT, values.repository), report, app, signed, left, terminal, folder, isMadeUp: values['made-up'] !== undefined, isStopped: stop.signal.aborted })
  } finally {
    stop.end()
  }
}

/** As it stands on the screen, so that somebody can type it. */
const shownAs = (name: string): string => plainly(name).replaceAll(/\s+/g, ' ').trim()
const things = (count: number): string => `${count} ${count === 1 ? 'thing' : 'things'}`

async function givenOf(terminal: Terminal, asks: NonNullable<Awaited<ReturnType<(typeof ROUNDS)[string]>>['asks']>, { isProgram, mailbox }: SignedIn, isReadsOnly: boolean): Promise<Record<string, string>> {
  const given: Record<string, string> = mailbox === null ? {} : { mailbox }
  const open = Object.entries(asks).filter(([name, { isForProgram }]) => !Object.hasOwn(given, name) && (!isForProgram || isProgram))
  if (open.length === 0) return given
  terminal.say(isReadsOnly ? '\nWhat should it look at? Enter alone leaves out what needs it.' : '\nWhat may the check work with? Enter alone leaves out what needs it.')
  for (const [name, { title, example, pattern }] of open) {
    for (;;) {
      const answer = await terminal.ask(`${title.en}, such as "${example}":`)
      if (answer !== '' && pattern !== undefined && !new RegExp(pattern).test(answer)) {
        terminal.say(`It looks like this: ${example}`)
        continue
      }
      if (answer !== '') given[name] = answer
      break
    }
  }
  return given
}

interface Stop {
  signal: AbortSignal
  /** What stands over there at this moment. */
  made: readonly Made[]
  now(): void
  end(): void
}
/** The first Ctrl+C ends the check after the call that runs, and takes everything away. The second one ends the program, and says what is left. */
function stopper(terminal: Terminal, system: string): Stop {
  const control = new AbortController()
  const stop: Stop = {
    signal: control.signal, made: [],
    now() {
      if (!control.signal.aborted) {
        control.abort()
        terminal.say('Stopping. What the check has made is taken away first. Ctrl+C once more ends it at once.')
        return
      }
      terminal.say('Ended at once.')
      sayLeft(terminal, stop.made.map(({ action, name, at }) => ({ action, name, at, isForGood: false })))
      if (stop.made.length > 0) terminal.say(`The next check with this account takes it away, or: bun run connection:prove ${system} --clean-up`)
      process.exit(130)
    },
    end() {
      for (const name of SIGNALS) signals.removeListener(name, stop.now)
    },
  }
  for (const name of SIGNALS) signals.on(name, stop.now)
  return stop
}
/** Ctrl+C, whoever ends the program, and a terminal that somebody closes. */
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP']
const signals: NodeJS.EventEmitter = process

async function takenAway(kept: Kept, { app, round, doors, journals, terminal, stop }: { app: AppDescription; round: Awaited<ReturnType<(typeof ROUNDS)[string]>>; doors: ReturnType<typeof connectorDoors>; journals: Journals; terminal: Terminal; stop: Stop }): Promise<LeftBehind[]> {
  terminal.say(`An earlier check has left ${things(kept.made.length)} here. That goes first.`)
  const journal = journals.goOn(kept)
  const check = new Check({
    app, round, doors, copy: null, number: kept.number, may: { changes: true, lasts: false }, signal: stop.signal, tell: progress(terminal).tell,
    journal: { write: async (made) => { stop.made = made; await journal.write(made) } },
  })
  const { left } = await check.takenAway(kept.made)
  if (left.every(({ isForGood }) => isForGood)) journals.forget(kept)
  return left
}

/** One line for each thing that is tried. What the system says itself comes only here, and never into the report. */
function progress(terminal: Terminal): { tell(said: Said): void } {
  const states = new Map<string, Checked['state']>()
  const words = new Map<string, string>()
  const SIGNS = { works: '✓', refused: '–', differs: '≠', not_tried: '·' } as const
  return {
    tell(said) {
      if (said.kind === 'begins') return terminal.now(`  … ${said.name}`)
      if (said.kind === 'takes_away') return terminal.now(`  … taking away: ${said.name}`)
      if (said.kind === 'waits') return terminal.now(`  … ${{ busy: 'the system takes no more calls for now', away: 'the system does not answer', late: 'the system does not show it yet' }[said.why]}. Again in ${sayLength(said.ms)}`)
      if (said.kind === 'no') return void words.set(said.name, said.words)
      const { kind, name, state, ms, differences } = said.result
      const key = `${kind} ${name}`
      // it is tried several times, and said again only when it stands otherwise
      if (states.get(key) === state) return
      states.set(key, state)
      terminal.say(`  ${SIGNS[state]} ${name}${state === 'works' ? (ms === null ? '' : `, ${sayMs(ms)}`) : `: ${state === 'differs' ? differences.map(sayDifference).join('; ') : sayWhy(said.result)}`}`)
      const own = words.get(name)
      if (state !== 'works' && state !== 'not_tried' && own) terminal.say(`      ${own.replaceAll(/\s+/g, ' ').slice(0, 500)}`)
      words.delete(name)
    },
  }
}

/** True: something is left. */
function sayLeft(terminal: Terminal, left: readonly LeftBehind[]): boolean {
  if (left.length === 0) return false
  terminal.say(`\nLeft over there, ${things(left.length)}:`)
  for (const { name, action, at, isForGood } of left) terminal.say(`  ${name} (${action})${at === null ? ', and nobody knows where: the answer to it did not come' : `: ${at}`}${isForGood ? '. Nobody can take it away' : ''}`)
  return true
}

interface End { /** Where the description of the system lies, and the tests for what differs. */ repository: string; report: CheckReport; app: AppDescription; signed: SignedIn; left: LeftBehind[]; terminal: Terminal; folder: string; isMadeUp: boolean; isStopped: boolean }
function end({ repository, report, app, signed, left, terminal, folder, isMadeUp, isStopped }: End): number {
  const counts = countsOf(report.results)
  terminal.say(`\n${counts.works} work, ${counts.refused} refused and right so, ${counts.differs} differ from our copy, ${counts.not_tried} not tried. It took ${sayLength(report.ms)}.`)
  terminal.say(report.made === 0 ? 'It made nothing.' : `It made ${things(report.made)} and took ${report.takenAway} away again.`)
  const isLeft = sayLeft(terminal, left)

  mkdirSync(folder, { recursive: true })
  const file = freeName(folder, `${report.system}-${report.day}`, '.md')
  writeFileSync(file, reportText(report, app, { way: signed.words }))
  terminal.say(`\nThe report holds nothing of the account and can go into an issue: ${file}`)
  const tests = testText(report)
  if (tests !== null) {
    // what a made-up copy says otherwise than itself belongs into no test of this repository
    const place = isMadeUp ? folder : join(repository, 'packages/agent-connectors/src/proof/__tests__/found')
    mkdirSync(place, { recursive: true })
    const at = freeName(place, `${report.system}-${report.day}`, '.test.ts')
    writeFileSync(at, tests)
    terminal.say(`A test for each difference, red until our copy says the same: ${at}`)
  }
  if (isStopped) return 130
  if (!isMadeUp && counts.differs === 0 && report.isWhole) {
    const path = join(repository, 'packages/agent-connectors/apps', report.system, 'app.yaml')
    writeFileSync(path, withTried(readFileSync(path, 'utf8'), { on: report.day, version: versionOf(app), without: withoutOf(report, app) }))
    terminal.say(`"tried_with: real_account" stands in ${path} now. Look at it, run "bun run catalogue" in packages/agent-connectors, and commit both.`)
  }
  return counts.differs > 0 || isLeft ? 1 : 0
}
/** What of the catalogue has not been seen to work. */
const withoutOf = ({ results }: CheckReport, { actions, starts = {} }: AppDescription): string[] => {
  const works = new Set(results.filter(({ state, isOnlyAsked }) => state === 'works' && !isOnlyAsked).map(({ name }) => name))
  return [...Object.keys(actions), ...Object.keys(starts)].filter((name) => !works.has(name))
}

/** Nothing of an earlier check of this day is written over. */
function freeName(folder: string, name: string, ending: string): string {
  for (let time = 1; ; time++) {
    const path = join(folder, `${name}${time === 1 ? '' : `-${time}`}${ending}`)
    if (!existsSync(path)) return path
  }
}

/** What a check says on the screen, how somebody stops it, and what it writes down at its end (RDY-3). The same for a system and for a bot. */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Checked, type CheckReport, countsOf, type LeftBehind, type Made, reportText, type Said, sayDifference, sayLength, sayMs, sayWhy, testText } from '@nexgile/agent-connectors/proof'
import { plainly, type Terminal } from './terminal.ts'

/** As it stands on the screen, so that somebody can type it. */
export const shownAs = (name: string): string => plainly(name).replaceAll(/\s+/g, ' ').trim()
export const things = (count: number): string => `${count} ${count === 1 ? 'thing' : 'things'}`

export interface Stop {
  signal: AbortSignal
  /** What stands over there at this moment. */
  made: readonly Made[]
  now(): void
  end(): void
}
/** The first Ctrl+C ends the check after the call that runs, and takes everything away. The second one ends the program, and says what is left. */
export function stopper(terminal: Terminal, system: string): Stop {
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

/** One line for each thing that is tried. What the system says itself comes only here, and never into the report. */
export function progress(terminal: Terminal): { tell(said: Said): void } {
  const states = new Map<string, Checked['state']>()
  const words = new Map<string, string>()
  const SIGNS = { works: '✓', refused: '–', differs: '≠', not_tried: '·' } as const
  return {
    tell(said) {
      if (said.kind === 'begins') return terminal.now(`  … ${said.name}`)
      if (said.kind === 'takes_away') return terminal.now(`  … taking away: ${said.name}`)
      if (said.kind === 'waits') return terminal.now(`  … ${{ busy: 'the system takes no more calls for now', away: 'the system does not answer', late: 'the system does not show it yet' }[said.why]}. Again in ${sayLength(said.ms)}`)
      if (said.kind === 'no') return void words.set(said.name, said.words)
      if (said.kind === 'looked_for') return terminal.say(said.isThere ? '  It is there.' : '  It did not come.')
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
export function sayLeft(terminal: Terminal, left: readonly LeftBehind[]): boolean {
  if (left.length === 0) return false
  terminal.say(`\nLeft over there, ${things(left.length)}:`)
  for (const { name, action, at, isForGood } of left) terminal.say(`  ${name} (${action})${at === null ? ', and nobody knows where: the answer to it did not come' : `: ${at}`}${isForGood ? '. Nobody can take it away' : ''}`)
  return true
}

/** Says what came of it, and writes the report and the tests. `repositoryTests`: where the tests of a real system lie; what a made-up copy says otherwise than itself belongs into none of them. True: something differs, or something is left. */
export function writeDown({ report, name, way, isMadeUp, left, terminal, folder, repositoryTests }: { report: CheckReport; name: string; way: string; isMadeUp: boolean; left: readonly LeftBehind[]; terminal: Terminal; folder: string; repositoryTests: string }): boolean {
  const tests = isMadeUp ? folder : repositoryTests
  const counts = countsOf(report.results)
  terminal.say(`\n${counts.works} work, ${counts.refused} refused and right so, ${counts.differs} differ from our copy, ${counts.not_tried} not tried. It took ${sayLength(report.ms)}.`)
  terminal.say(report.made === 0 ? 'It made nothing.' : `It made ${things(report.made)} and took ${report.takenAway} away again.`)
  const isLeft = sayLeft(terminal, left)

  mkdirSync(folder, { recursive: true })
  const file = freeName(folder, `${report.system}-${report.day}`, '.md')
  writeFileSync(file, reportText(report, { name }, { way, isMadeUp }))
  terminal.say(`\nThe report holds nothing of the account and can go into an issue: ${file}`)
  const text = testText(report)
  if (text !== null) {
    mkdirSync(tests, { recursive: true })
    const at = freeName(tests, `${report.system}-${report.day}`, '.test.ts')
    writeFileSync(at, text)
    terminal.say(`A test for each difference, red until our copy says the same: ${at}`)
  }
  return counts.differs > 0 || isLeft
}

/** Nothing of an earlier check of this day is written over. */
export function freeName(folder: string, name: string, ending: string): string {
  for (let time = 1; ; time++) {
    const path = join(folder, `${name}${time === 1 ? '' : `-${time}`}${ending}`)
    if (!existsSync(path)) return path
  }
}

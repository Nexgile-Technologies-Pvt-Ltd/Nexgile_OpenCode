/**
 * One run of `bun run specs:depth new|existing|change|page|all` (MSR-2): its parts one after another, each of them until
 * its last step, a limit or a mistake; whatever happened, what is written by then is exported, and everything is told.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { requirementsOf } from '../read-page.ts'
import type { RunPart } from '../shape.ts'
import { collect, SETTLED_MS, writeExport } from './export.ts'
import { DO, type StepsOf } from './parts.ts'
import { CannotRun, exportOf, folderOf, lockRuns, newPart, runsOf, runToGoOn, saveRun, spentOf, STEPS, SWITCHES, TITLES, type From, type PartState, type RunState } from './state.ts'
import { patient, refusalOf, Stopped, type Api, type Money, type World } from './world.ts'

export interface RunOptions {
  parts: readonly RunPart[]
  from?: From
  /** US dollars, of the whole run with everything that it spent before `from` */
  budgetUsd: number
  /** The provider's name of it; of a run that goes on, the one that it began with */
  model?: string
  /** The switches of what not every customer has yet; of a run that goes on, those that it began with */
  switches?: readonly string[]
}

/** What a run needs of the machine that it is on. Tests give a made-up one. */
export interface Host {
  runsDir: string
  /** Everything that must be there, before anything is made: a {@link CannotRun} says what is missing. */
  check(parts: readonly RunPart[]): Promise<void>
  commit(): string
  defaultModel: string
  signIn(): Promise<{ api: Api; userId: string; dispose(): Promise<void> }>
  /** A new organisation with the model as its AI connection and the switches on */
  makeOrg(api: Api, model: string, switches: readonly string[]): Promise<{ id: string; slug: string }>
  /** The product of a part in its project */
  load(part: RunPart, org: { slug: string }, without: readonly string[]): Promise<NonNullable<PartState['project']>>
  money(budgetUsd: number, spentBefore: number): Money & { done(): void }
  /** Everything that the model of this machine has cost, whoever asked it */
  meterUsd(): number
  isInterrupted(): boolean
  say(line: string): void
  sleep(ms: number): Promise<void>
  now(): number
}

export interface RunResult {
  run: RunState
  folder: string
  /** The folder of the export of each part that has one */
  exports: Partial<Record<RunPart, string>>
  seconds: number
  usd: number
  /** The first part that is not finished, with its step */
  goOnFrom: From | null
  /** The limit has no room for another request */
  isSpent: boolean
}

const twoDigits = (n: number): string => String(n).padStart(2, '0')
/** `20261230-191205-4f2a`: sorts by its time, and two runs of one second differ. */
function newId(at: Date): string {
  const [y, mo, d, h, mi, s] = [at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate(), at.getUTCHours(), at.getUTCMinutes(), at.getUTCSeconds()]
  return `${y}${twoDigits(mo!)}${twoDigits(d!)}-${twoDigits(h!)}${twoDigits(mi!)}${twoDigits(s!)}-${crypto.randomUUID().slice(0, 4)}`
}

/** `change` goes on from a finished `new`: its own, or the newest one on this machine that had no meeting yet. */
function runOf(host: Host, { parts, from, model, switches = SWITCHES }: RunOptions): RunState {
  const runs = runsOf(host.runsDir)
  if (from) return runToGoOn(runs, from)
  if (parts[0] === 'change') {
    const found = runs.find((r) => r.parts.new?.next === null && r.parts.change?.next !== null)
    if (!found) throw new CannotRun('change needs a product that `new` finished and that had no meeting yet: run `bun run specs:depth new` first')
    return found
  }
  const at = new Date(host.now())
  return { format: 1, id: newId(at), commit: host.commit(), model: model ?? host.defaultModel, startedAt: at.toISOString(), org: null, switches: [...switches], budgetUsd: 0, parts: {} }
}

export async function runDepth(options: RunOptions, host: Host): Promise<RunResult> {
  const { parts, from, budgetUsd } = options
  const started = host.now()
  await host.check(parts)
  const release = lockRuns(host.runsDir)
  try {
    const run = runOf(host, options)
    if (options.switches && options.switches.join() !== run.switches.join()) throw new CannotRun(`run ${run.id} was begun with ${run.switches.join(', ') || 'no switch'} on: leave --switches out to go on with it, or begin a new run`)
    if (options.model && options.model !== run.model) throw new CannotRun(`run ${run.id} was begun with ${run.model}: leave --model out to go on with it, or begin a new run`)
    run.budgetUsd = budgetUsd
    // a run that was killed could not write down its last cents, and the agent went on for a while without it
    const killed = Object.values(run.parts).find((p) => p.state === 'running')
    if (killed && run.meterUsd !== undefined) killed.usd += Math.max(0, host.meterUsd() - run.meterUsd)
    const before = spentOf(run)
    if (before >= budgetUsd) throw new CannotRun(`run ${run.id} has spent $${before.toFixed(2)} already: go on with a larger --budget than ${budgetUsd}`)
    const save = () => {
      run.meterUsd = host.meterUsd()
      saveRun(host.runsDir, run)
    }
    host.say(`Run ${run.id} with ${run.model}, at most $${budgetUsd.toFixed(2)}${before > 0 ? `, $${before.toFixed(2)} of it spent before` : ''}: ${folderOf(host.runsDir, run)}`)
    let isSpent = false
    const { api: raw, userId, dispose } = await host.signIn()
    try {
      const api = patient(raw, host.sleep)
      run.org ??= await host.makeOrg(api, run.model, run.switches)
      save()
      const money = host.money(budgetUsd, before)
      try {
        const todo = from ? parts.slice(parts.indexOf(from.part)) : parts
        for (const part of todo) {
          const first = part === from?.part ? from.step : undefined
          await onePart({ host, run, save, api, userId, money, budgetUsd }, part, first)
        }
        isSpent = money.over() !== null
      } finally {
        money.done()
      }
    } finally {
      await dispose()
    }
    const exports = Object.fromEntries(parts.map((p) => [p, exportOf(host.runsDir, run, p)] as const).filter(([, folder]) => existsSync(join(folder, 'export.json'))))
    const open = parts.find((p) => run.parts[p]?.next !== null)
    return { run, folder: folderOf(host.runsDir, run), exports, seconds: (host.now() - started) / 1_000, usd: spentOf(run), goOnFrom: open ? { part: open, step: run.parts[open]?.next ?? STEPS[open][0] } : null, isSpent }
  } finally {
    release()
  }
}

interface Running {
  host: Host
  run: RunState
  save(): void
  api: Api
  userId: string
  money: Money
  budgetUsd: number
}

/** Why a part is not begun at all, or null. */
function notNow({ host, run, money }: Running, part: RunPart, step: string): string | null {
  if (host.isInterrupted()) return 'Stopped by hand'
  if (part === 'change' && run.parts.new?.next !== null) return 'It goes on from what `new` wrote, and that did not finish'
  // reading what is there costs nothing
  return step === 'export' ? null : money.over()
}

async function onePart(r: Running, part: RunPart, first: string | undefined): Promise<void> {
  const { host, run, save, money } = r
  const state = (run.parts[part] ??= newPart(part))
  if (first) state.next = first
  if (state.next === null) return host.say(`${part}: finished before`)
  const not = notNow(r, part, state.next)
  if (not) {
    if (state.state === 'waiting') state.why = not
    save()
    return host.say(`${part}: not begun. ${not}`)
  }
  if (part === 'change') state.project = run.parts.new!.project

  const spentBefore = money.spentUsd() - state.usd
  const w: World = {
    api: r.api, orgId: run.org!.id, userId: r.userId, switches: run.switches, money, part: state, sleep: host.sleep, now: host.now, isInterrupted: host.isInterrupted,
    say: (line) => host.say(`  ${line}`),
    save() {
      state.usd = Math.max(0, money.spentUsd() - spentBefore)
      save()
    },
  }
  const steps: StepsOf = {
    w,
    budgetLeft: () => Math.max(0, r.budgetUsd - money.spentUsd()),
    async load({ without }) {
      state.project = await host.load(part, run.org!, without)
    },
  }
  state.state = 'running'
  state.why = null
  save()

  const all: readonly string[] = STEPS[part]
  const does = DO[part] as Record<string, (s: StepsOf) => Promise<void>>
  try {
    for (const step of all.slice(all.indexOf(state.next), -1)) {
      host.say(`${part}: ${step}`)
      const begun = host.now()
      try {
        await does[step]!(steps)
      } finally {
        // what a customer waits for: loading made-up files is ours
        if (step !== 'load') state.seconds += (host.now() - begun) / 1_000
        w.save()
      }
      state.next = all[all.indexOf(step) + 1]!
      save()
    }
    state.state = 'finished'
  } catch (error) {
    const refusal = refusalOf(error)
    state.state = error instanceof Stopped ? 'stopped' : 'failed'
    state.why = refusal.what
    if (!(error instanceof Stopped)) state.errors.push({ at: state.next, ...refusal })
    host.say(`${part}: ${state.state} at ${state.next}. ${refusal.what}`)
  }
  save()
  if (state.project) await exportPart(r, w, part)
  save()
}

/** Also of a part that did not come to its end: what was written until then is worth reading, and is what a limit leaves. */
async function exportPart({ host, run }: Running, w: World, part: RunPart): Promise<void> {
  const state = w.part
  host.say(`${part}: export`)
  try {
    // a step that stopped may have changed pages a moment ago
    await w.sleep(SETTLED_MS)
    const value = await collect(w, run, part)
    writeExport(exportOf(host.runsDir, run, part), value)
    const written = value.pages.filter((p) => !p.starter)
    state.pages = written.length
    state.criteria = written.flatMap(requirementsOf).reduce((sum, r) => sum + r.criteria.length, 0)
    if (state.state === 'finished') state.next = null
    host.say(`  ${state.pages} pages, ${state.criteria} criteria, ${value.comments.length} comments, ${value.questions.length} questions in ${join(exportOf(host.runsDir, run, part), 'export.json')}, from ${state.project!.url}`)
  } catch (error) {
    const { code, what } = refusalOf(error)
    host.say(`${part}: the export failed. ${what}`)
    if (state.state !== 'finished') return
    state.state = 'failed'
    state.why = what
    state.errors.push({ at: 'export', code, what })
  }
}

/** What a part is about: the pages of a product, the places that a meeting changed, the criteria of one page. */
const madeOf = (part: RunPart, s: PartState): string => (part === 'change' ? `${s.places} places` : part === 'page' ? `${s.criteria} criteria` : `${s.pages} pages`)
const usd = (amount: number): string => `$${amount.toFixed(2)}`
const minutes = (seconds: number): string => `${(seconds / 60).toFixed(1)} min`

/** What is told at the end: every part with how it ended, and the command that goes on. */
export function sayResult({ run, folder, seconds, usd: spent, goOnFrom, isSpent }: RunResult, parts: readonly RunPart[]): string {
  const rows = parts.map((p) => {
    const s = run.parts[p]
    const begun = s && s.state !== 'waiting' ? s : null
    return [TITLES[p], begun?.state ?? 'not begun', begun ? madeOf(p, begun) : '', begun ? minutes(begun.seconds) : '', begun ? usd(begun.usd) : '', s?.why ?? '']
  })
  const wide = [0, 1, 2, 3, 4].map((i) => Math.max(...rows.map((r) => r[i]!.length)))
  const table = rows.map((r) => r.map((cell, i) => (i < 5 ? cell.padEnd(wide[i]!) : cell)).join('  ').trimEnd())
  const lines = [...table, `${minutes(seconds)}, ${usd(spent)} of ${usd(run.budgetUsd)}, in ${folder}`]
  if (goOnFrom) {
    const which = parts.length === 1 ? parts[0]! : 'all'
    // what was spent counts, so that the same limit would end it again at once
    const more = isSpent || spent > run.budgetUsd * 0.8 ? Math.ceil(run.budgetUsd * 2) : run.budgetUsd
    lines.push(`Go on with: bun run specs:depth ${which} --from=${goOnFrom.part}:${goOnFrom.step} --budget=${more}`)
  }
  return lines.join('\n')
}

/** 0: every part is finished; 3: a limit or a person stopped one; 1: something failed. */
export function exitCodeOf({ run }: Pick<RunResult, 'run'>, parts: readonly RunPart[]): number {
  const states = parts.map((p) => run.parts[p]?.state ?? 'waiting')
  if (states.includes('failed')) return 1
  return states.every((s) => s === 'finished') ? 0 : 3
}

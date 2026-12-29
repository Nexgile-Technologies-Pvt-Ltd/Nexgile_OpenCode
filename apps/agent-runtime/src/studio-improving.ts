/**
 * An agent gets better out of what went wrong in its real work (QUA-5, docs/agents/improve.md), when somebody in Studio asks for it: first which groups
 * of mistakes there are, then a change for one of them. The area with the real work says in its settings in which area for tests that is done
 * (`improvesIn`), and without that nobody reads a case for it. The groups are made in this program, because they are made out of real cases. The change
 * is written and tried in a program of its own, which only gets cases with made-up data.
 */
import { type CaseTestDeskOptions, strictFinder } from '@nexgile/agent-runtime/case-tests'
import { pause } from '@nexgile/agent-runtime/clock'
import type { ContentPolicy, MeaningFinder } from '@nexgile/agent-runtime/content-checks'
import type { Clock, ContentChecks, ModelClient, Stops } from '@nexgile/agent-runtime/contracts'
import { CasesOfGroup, type CasesToTry, NoGroups, WrongGroupsDesk } from '@nexgile/agent-runtime/improve'
import { addAreaEvent, type StoredRunRecord } from '@nexgile/agent-runtime/record'
import { getWrongCases, getWrongGroup, listCasesOfGroup, type Store } from '@nexgile/agent-runtime/store'
import { OrderFailed, type OrderInput, OrderLeft, type OrderRunner } from '@nexgile/agent-runtime/studio-link'
import { readPackage } from '@nexgile/agent-spec/files'
import { compareChange, type GroupsReport, IMPROVE_LIMITS as L, type ImproveReport, ImproveReportSchema, type ImproveOrder, type ImproveState } from '@nexgile/agent-spec/improve'
import { unpackPackage } from '@nexgile/agent-spec/release'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import type { ImproveLine, ImproveWork } from './improve-command.ts'
import { errorWords, type Log } from './log.ts'
import type { Settings } from './settings.ts'
import { endedWithout, type OrderPrograms, type Signals } from './studio-program.ts'

export interface StudioImprovingOptions {
  settings: Pick<Settings, 'areas' | 'encryptionKeys'>
  areaSettings: Pick<AreaSettingsNow, 'of'>
  store: Store
  record: Pick<StoredRunRecord, 'each'>
  releases: CaseTestDeskOptions['releases']
  files: CaseTestDeskOptions['files']
  content: Pick<ContentChecks, 'check' | 'reveal'>
  policyOf(areaId: string, of: { release?: string }): Promise<ContentPolicy>
  meanings: MeaningFinder
  models: ModelClient
  stops: Pick<Stops, 'covering'>
  programs: Pick<OrderPrograms, 'inTurn' | 'run'> | null
  clock: Clock
  log: Log
}

/** The area for tests in which what went wrong in `area` may be used. Null: none. */
export const improvesInOf = ({ settings, areaSettings }: Pick<StudioImprovingOptions, 'settings' | 'areaSettings'>, area: string): string | null =>
  (settings.areas.some(({ id }) => id === area) && hasFeature(settings, area, 'quality') && areaSettings.of(area, 'improvesIn')) || null

/** Whoever stops an area does not wait longer than this for a change that is being tried. */
const LOOK_FOR_STOPS_MS = 2_000
/** Makes the cases of a group ready so many at once: each of them is read from the database, step by step. */
const AT_ONCE = 4

export class StudioImproving {
  private readonly desk: WrongGroupsDesk

  constructor(private readonly options: StudioImprovingOptions) {
    const { settings, areaSettings } = options
    this.desk = new WrongGroupsDesk({ ...options, policyOf: (area) => options.policyOf(area, {}), keys: settings.encryptionKeys, modelOf: (area, role) => areaSettings.of(area, 'models')[role]?.model ?? null })
  }

  readonly groups: OrderRunner<'groups'> = (input) => this.whileItMay(input, (signals) => this.look(input, AbortSignal.any(Object.values(signals))))
  readonly improve: OrderRunner<'improve'> = (input) => this.whileItMay(input, (signals) => this.tryChange(input, signals))

  private async look({ order: { id, area, from, groups }, tell }: OrderInput<'groups'>, over: AbortSignal): Promise<GroupsReport> {
    const teller = new LastTeller(tell)
    try {
      const report = await this.desk.look(from, groups, { signal: over, onProgress: ({ looked, of, spentUsd }) => teller.add({ groups: { looked, of }, spentUsd }) })
      await teller.end()
      this.options.log.info('studio_groups_made', { order: id, area, from, groups: report.groups.length, waiting: report.waiting, end: report.end, costUsd: report.costUsd })
      return report
    } catch (error) {
      // what was said about the cases is kept, so the next one does the rest. What it has cost, Studio has to know
      await teller.end().catch(() => {})
      if (over.aborted) throw new OrderLeft('It was stopped, or this program ends.')
      if (error instanceof NoGroups) throw new OrderFailed('could_not_run', error.message)
      throw error
    }
  }

  private async tryChange({ order, archive, tell }: OrderInput<'improve'>, signals: Signals): Promise<ImproveReport> {
    const { programs, log, store, clock } = this.options
    const { area, from, improve } = order
    if (!programs) throw new OrderFailed('could_not_run', 'This Runtime was not started with a settings file, so it cannot start the program that tries a change.')
    const unpacked = unpackPackage(archive)
    const read = unpacked.ok ? readPackage(unpacked.files) : unpacked
    if (!read.ok) throw new OrderFailed('could_not_run', `This version of the package cannot be read: ${read.problems[0]!.message}`)
    return await programs.inTurn(signals, async (put, over) => {
      const work = await this.casesFor(from, improve, read.package.model, over)
      let answer = null as Extract<ImproveLine, { end: unknown } | { problem: string }> | null
      const teller = new LastTeller(tell)
      const args = ['--package', await put('package', archive), '--work', await put('work.json', JSON.stringify({ order: improve, ...work } satisfies ImproveWork))] as const
      const ran = programs.run(order, ['improve', ...args], {
        over, leaving: signals.leaving,
        take(told) {
          const line = told as ImproveLine
          if ('state' in line) teller.add({ improve: line.state })
          else answer = line
        },
      })
      // also when it was stopped: what is over is not to be done again by the next program
      await ran.catch(() => {}).then(() => teller.end())
      const code = await ran
      if (answer && 'problem' in answer) throw new OrderFailed('could_not_run', answer.problem)
      if (!answer) throw endedWithout(code, 'The change was not tried to its end.')
      const report = ImproveReportSchema.parse(answer.end)
      const { verdict, fell } = compareChange(report.state)
      await store.inArea(from, (tx) => addAreaEvent(tx, clock, { type: 'improve.tried', v: 1, actor: { kind: 'system' }, details: { package: improve.package, group: improve.group, in: area, cases: report.state.cases.length, ways: triedWays(report.state), end: report.end, verdict, fell: fell.length, costUsd: report.state.spentUsd, for: 'studio' } }), 'improve.tried')
      log.info('studio_change_tried', { order: order.id, area, from, end: report.end, verdict, fell: fell.length, costUsd: report.state.spentUsd })
      return report
    })
  }

  /** A stop of one of the two areas holds for this too, also when it comes in the middle. What was told until then, Studio keeps. */
  private async whileItMay<T>({ order: { area, from }, stopped, closing, leaving }: Signals & { order: { area: string; from: string } }, work: (signals: Signals) => Promise<T>): Promise<T> {
    await this.mayRead(area, from)
    const [held, done] = [new AbortController(), new AbortController()]
    const { clock, log } = this.options
    const watch = async () => {
      while (!held.signal.aborted) {
        await pause(clock, LOOK_FOR_STOPS_MS, done.signal)
        // while the database is away, nobody can set a stop either
        const stop = await this.stopOf([from, area]).catch((error: unknown) => {
          log.warn('improving_stops_unread', errorWords(error))
          return null
        })
        if (stop) held.abort(stop)
      }
    }
    const watching = watch().catch(() => {})
    try {
      return await work({ stopped: AbortSignal.any([stopped, held.signal]), closing, leaving })
    } catch (error) {
      throw held.signal.aborted && error instanceof OrderLeft ? held.signal.reason : error
    } finally {
      done.abort()
      await watching
    }
  }

  private async stopOf(areas: readonly string[]): Promise<OrderFailed | null> {
    for (const areaId of areas) if (await this.options.stops.covering({ areaId })) return new OrderFailed('could_not_run', `The area "${areaId}" is stopped. Nothing goes on there until somebody takes the stop away.`)
    return null
  }

  /** The settings of the area with the real work decide, whatever Studio asks for. */
  private async mayRead(area: string, from: string): Promise<void> {
    if (!this.options.settings.areas.some(({ id }) => id === from)) throw new OrderFailed('area_unknown', `This Runtime has no area "${from}".`)
    if (improvesInOf(this.options, from) !== area) throw new OrderFailed('not_allowed', `The area "${from}" does not let its work be used to improve agents in "${area}". An administrator allows it with the setting "improvesIn" of "${from}".`)
    const stop = await this.stopOf([from, area])
    if (stop) throw stop
  }

  /** The cases of the group, the newest first, and some of each group that an earlier change has repaired. All of it with made-up data. */
  private async casesFor(from: string, { package: name, group, others, state }: ImproveOrder, pkg: AgentPackage, signal: AbortSignal): Promise<CasesToTry> {
    const { store, record, releases, files, content, policyOf, meanings, settings, clock } = this.options
    const found = await store.inArea(from, async (tx) => {
      const own = await getWrongGroup(tx, { package: name, group })
      if (!own) return null
      // whoever goes on takes the same cases. One that was deleted meanwhile keeps its place
      const rows = state ? await getWrongCases(tx, state.cases) : await listCasesOfGroup(tx, { package: name, group, limit: L.cases })
      const more = []
      for (const id of others.filter((id) => id !== group)) {
        const other = await getWrongGroup(tx, { package: name, group: id })
        if (other) more.push({ title: other.name, rows: await listCasesOfGroup(tx, { package: name, group: id, limit: L.casesOfOther }) })
      }
      return { own, ids: state?.cases ?? rows.map(({ id }) => id), rows: new Map(rows.map((row) => [row.id, row])), others: more }
    }, 'improve.cases')
    if (!found) throw new OrderFailed('could_not_run', 'This group is not there any more: the work in it was deleted, or it is now a part of another group. Look again at what goes wrong.')
    const make = new CasesOfGroup({ store, clock, keys: settings.encryptionKeys, record, releases, files, content, find: strictFinder(await policyOf(from, {}), meanings) })
    const { own } = found
    const cases = await sideBySide(found.ids, async (id) => ({ id, made: found.rows.has(id) ? await make.make(pkg, from, found.rows.get(id)!, own.name, signal) : null }))
    const made = await sideBySide(found.others.flatMap(({ title, rows }) => rows.map((row) => ({ title, row }))), async ({ title, row }) => ({ title, made: await make.make(pkg, from, row, title, signal) }))
    return {
      group: { name: own.name, cause: own.cause, agent: own.agent }, cases,
      // a test of the package runs anyway
      others: made.flatMap(({ title, made }) => (made && made.kind !== 'test' ? [{ title, made }] : [])),
    }
  }
}

const triedWays = ({ ways }: ImproveState): number => (ways ?? []).filter(({ runs }) => runs.length > 0).length

async function sideBySide<T, R>(list: readonly T[], work: (one: T) => Promise<R>): Promise<R[]> {
  const done: R[] = Array.from({ length: list.length })
  let next = 0
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, list.length) }, async () => {
    for (let at = next++; at < list.length; at = next++) done[at] = await work(list[at]!)
  }))
  return done
}

/** Tells Studio how far it is, one request after the other. Each one holds all of it, so only the newest one goes out next. */
class LastTeller<T> {
  private next: T | null = null
  private work: Promise<void> | null = null
  private problem: { error: unknown } | null = null

  constructor(private readonly tell: (progress: T) => Promise<void>) {}

  add(progress: T): void {
    this.next = progress
    this.work ??= this.send()
  }

  private async send(): Promise<void> {
    try {
      while (this.next) {
        const now = this.next
        this.next = null
        await this.tell(now)
      }
    } catch (error) {
      // it tries again by itself as long as Studio is away: nobody waits for this order any more
      this.problem = { error }
    } finally {
      this.work = null
    }
  }

  async end(): Promise<void> {
    while (this.work) await this.work
    if (this.problem) throw this.problem.error
  }
}

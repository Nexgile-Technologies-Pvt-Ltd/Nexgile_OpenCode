/** Conversations of people with the agents of an area (CHT-1, CHT-2): how the parts of the program take part in them. docs/agents/conversations.md is the page. */
import type { BudgetDesk } from '@nexgile/agent-runtime/budgets'
import { pause } from '@nexgile/agent-runtime/clock'
import type { Talks } from '@nexgile/agent-runtime/channels'
import type { HarmDesk } from '@nexgile/agent-runtime/content-checks'
import type { Clock, ContentChecks } from '@nexgile/agent-runtime/contracts'
import { Conversations, type ConversationsOptions, LiveTalks, type TalksElsewhere, talksOf } from '@nexgile/agent-runtime/conversations'
import type { PostgresEngine } from '@nexgile/agent-runtime/engine'
import type { Store, WholeRoom } from '@nexgile/agent-runtime/store'
import { whereWaits } from '@nexgile/agent-runtime/waiting'
import { choicesNow } from './area-settings/connection-choices.ts'
import type { DaysOfArea } from './closed-areas.ts'
import { type ConnectionsNow, headersPassedOn } from './connectors-part.ts'
import { hasFeature } from './features.ts'
import type { FileDesk } from './files-part.ts'
import type { Workflows } from './interpreter-part.ts'
import type { StartLine } from './starts-part.ts'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { errorWords, type Log } from './log.ts'
import { onParts } from './new-parts/where-on.ts'
import type { Part } from './parts.ts'
import { type Going, letGoOn } from './runs/go-on.ts'
import type { Runtime } from './runtime.ts'
import { CONVERSATION_DAYS, type Settings } from './settings.ts'

export interface LiveBase {
  settings: Pick<Settings, 'database' | 'encryptionKeys'>
  areaSettings: AreaSettingsNow
  store: Store
  content: ContentChecks
  log: Log
}

/** What brings the answers to the windows of people while they are written. It begins to work with the part below. */
export const createLiveTalks = ({ settings, areaSettings, store, content, log }: LiveBase): LiveTalks =>
  new LiveTalks({ store, content, keys: settings.encryptionKeys, databaseUrl: settings.database.url, shownToPeople: (area) => areaSettings.of(area, 'content').shownToPeople, onProblem: (error) => log.warn('conversation_not_followed', errorWords(error)) })

export interface ConversationsBase {
  settings: Pick<Settings, 'areas' | 'development' | 'encryptionKeys'>
  areaSettings: AreaSettingsNow
  connectionsNow: ConnectionsNow
  store: Store
  releases: ConversationsOptions['releases']
  content: ContentChecks
  harm: HarmDesk
  engine: PostgresEngine
  workflows: Pick<Workflows, 'cancel'>
  line: StartLine
  clock: Clock
  files: FileDesk
  live: LiveTalks
  log: Log
  budgets: BudgetDesk
  ownData: NonNullable<ConstructorParameters<typeof Conversations>[0]['ownData']>
  dangers: NonNullable<ConstructorParameters<typeof Conversations>[0]['dangers']>
  wanted: NonNullable<ConstructorParameters<typeof Conversations>[0]['wanted']>
  room?: WholeRoom | undefined
  outside: TalksElsewhere
  closedAreas: ReadonlyMap<string, DaysOfArea>
  /** There as soon as somebody asks for an answer once more. */
  runtime(): Runtime
}

export function createConversations({ settings, closedAreas, areaSettings, connectionsNow, store, releases, content, harm, engine, workflows, line, clock, files, live, budgets, ownData, dangers, wanted, room, outside, log, runtime }: ConversationsBase): { conversations: Conversations; part: Part } {
  const areas = new Map(settings.areas.map((area) => [area.id, area]))
  const conversations = new Conversations({
    store, releases, content, harm, keys: settings.encryptionKeys, clock, engine, files, budgets, ownData, dangers, wanted, room, outside, ...line,
    passesOn: headersPassedOn(connectionsNow), choices: choicesNow(settings, areaSettings), looksAtWork: (id) => hasFeature(settings, id, 'quality'),
    // an area that was closed keeps what it has until its time is over, by the days that it had last
    settingsOf: (id) => ({ ...(areas.get(id)?.conversations ?? { releaseDays: CONVERSATION_DAYS, messageDays: closedAreas.get(id)?.messageDays ?? null, summaryDays: closedAreas.get(id)?.summaryDays ?? null }), recordDays: (areas.get(id) ?? closedAreas.get(id))?.recordDays ?? null, shownToPeople: areaSettings.of(id, 'content').shownToPeople }),
    cancel: (run) => workflows.cancel(run),
    async goOn(area, runId, { person, reason }) {
      const { kind } = await letGoOn(runtime(), area, { runId, by: person, reason })
      return kind === 'not_failed' && (await engine.status(runId)) === 'running' ? 'goes_on_already' : WENT[kind]
    },
    isTest: settings.development !== null,
  })
  return { conversations, part: conversationsPart(() => settings.areas.flatMap(({ id }) => (hasFeature(settings, id, 'chat') ? [id] : [])), (hear) => onParts(areaSettings, hear), { store, conversations, live, clock, log }) }
}

/** How often the runs of answers are looked for that somebody has stopped and that nobody ends, because their program is gone. */
const LOOK_MS = 10_000
/** And how often the events of old answers are deleted: every so many of these looks. */
const FOLD_EVERY = 6

/** `areas`: those in which people talk with agents now. Until there is one, nothing of this works at all. */
function conversationsPart(areas: () => readonly string[], onChange: (hear: () => void) => () => void, { store, conversations, live, clock, log }: { store: Store; conversations: Conversations; live: LiveTalks; clock: Clock; log: Log }): Part {
  const stopped = new AbortController()
  const { signal } = stopped
  let work = Promise.resolve()
  const where = whereWaits({ store, clock }, 'conversations.where', ['stoppedAnswers'])

  const run = async (): Promise<void> => {
    for (let round = 1; !signal.aborted; round++) {
      const all = areas()
      const waits = new Set(await where.among(all))
      for (const area of all) {
        if (signal.aborted) break
        try {
          if (waits.has(area)) await conversations.endStopped(area)
          if (round % FOLD_EVERY === 0) while (!signal.aborted && (await conversations.foldEvents(area)) > 0);
        } catch (error) {
          log.warn('conversations_not_looked_at', { area, ...errorWords(error) })
        }
      }
      await pause(clock, LOOK_MS, signal).catch(() => {})
    }
  }

  let isAtWork = false
  const begin = (): void => {
    if (isAtWork || areas().length === 0) return
    isAtWork = true
    live.start()
    work = run()
  }
  let forget = (): void => {}
  return {
    name: 'conversations',
    async start() {
      begin()
      forget = onChange(begin)
    },
    async stop() {
      forget()
      stopped.abort()
      // they go on at another program, and at this one while it still answers: the program ends `live` itself, when everything else is done
      live.handOver()
      await work
    },
  }
}

const WENT: Record<Going['kind'], Awaited<ReturnType<ConversationsOptions['goOn']>>> = {
  goes_on: 'goes_on', result_unknown: 'result_unknown', not_failed: 'not_failed', no_such_run: 'not_failed', data_deleted: 'not_failed', overdue: 'not_failed', repeated: 'not_failed', settled: 'not_failed', one_by_one: 'not_failed', run_inside: 'not_failed',
}

/** Where the Console shows a conversation to the person whose it is, on the pages for employees: they are there for everybody who may talk with an agent. */
export const conversationAddress = ({ origin, path }: Settings['address'], area: string, id: string, sheet?: { sheet: number; version: number }): string =>
  `${origin}${path}/work/${encodeURIComponent(area)}/chat/${encodeURIComponent(id)}${sheet ? `?sheet=${sheet.sheet}&version=${sheet.version}` : ''}`

/** The same conversations for the chat programs of people. Where an area has none, nobody finds an agent there. */
export function talksIn(settings: Pick<Settings, 'address' | 'areas'>, conversations: Conversations, files: FileDesk): Talks {
  const talks = talksOf({ conversations, files, linkTo: (area, id, sheet) => conversationAddress(settings.address, area, id, sheet) })
  const isOn = (area: string): boolean => hasFeature(settings, area, 'chat')
  return {
    agents: (area, person) => (isOn(area) ? talks.agents(area, person) : Promise.resolve([])),
    say: (said) => (isOn(said.areaId) ? talks.say(said) : Promise.resolve({ kind: 'refused', message: 'There are no conversations with agents in this area.' })),
    turn: (area, at) => talks.turn(area, at),
    stop: (area, asked) => talks.stop(area, asked),
    file: (area, personId, ref) => talks.file(area, personId, ref),
  }
}

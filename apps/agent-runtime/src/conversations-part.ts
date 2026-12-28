/** Conversations of people with the agents of an area (CHT-1): how the parts of the program take part in them. docs/agents/conversations.md is the page. */
import type { Talks } from '@nexgile/agent-runtime/channels'
import type { Clock, ContentChecks } from '@nexgile/agent-runtime/contracts'
import { Conversations, type ConversationsOptions, talksOf } from '@nexgile/agent-runtime/conversations'
import type { PostgresEngine } from '@nexgile/agent-runtime/engine'
import type { Store } from '@nexgile/agent-runtime/store'
import { headersPassedOn } from './connectors-part.ts'
import { hasFeature } from './features.ts'
import type { FileDesk } from './files-part.ts'
import type { Workflows } from './interpreter-part.ts'
import type { StartLine } from './starts-part.ts'
import { type Going, letGoOn } from './runs/go-on.ts'
import type { Runtime } from './runtime.ts'
import { CONVERSATION_DAYS, type Settings } from './settings.ts'

export interface ConversationsBase {
  settings: Pick<Settings, 'areas' | 'development' | 'encryptionKeys'>
  store: Store
  releases: ConversationsOptions['releases']
  content: ContentChecks
  engine: PostgresEngine
  workflows: Pick<Workflows, 'cancel'>
  line: StartLine
  clock: Clock
  files: FileDesk
  /** There as soon as somebody asks for an answer once more. */
  runtime(): Runtime
}

export function createConversations({ settings, store, releases, content, engine, workflows, line, clock, files, runtime }: ConversationsBase): Conversations {
  const areas = new Map(settings.areas.map((area) => [area.id, area]))
  return new Conversations({
    store, releases, content, keys: settings.encryptionKeys, clock, engine, files, ...line,
    passesOn: headersPassedOn(settings),
    // an area that was closed keeps what it has until its time is over
    settingsOf: (id) => ({ releaseDays: areas.get(id)?.conversations.releaseDays ?? CONVERSATION_DAYS, recordDays: areas.get(id)?.recordDays ?? null }),
    cancel: (run) => workflows.cancel(run),
    async goOn(area, runId, { person, reason }) {
      const { kind } = await letGoOn(runtime(), area, { runId, by: person, reason })
      return kind === 'not_failed' && (await engine.status(runId)) === 'running' ? 'goes_on_already' : WENT[kind]
    },
    isTest: settings.development !== null,
  })
}

const WENT: Record<Going['kind'], Awaited<ReturnType<ConversationsOptions['goOn']>>> = {
  goes_on: 'goes_on', result_unknown: 'result_unknown', not_failed: 'not_failed', no_such_run: 'not_failed', data_deleted: 'not_failed', overdue: 'not_failed', one_by_one: 'not_failed', run_inside: 'not_failed',
}

/** The same conversations for the chat programs of people. Where an area has none, nobody finds an agent there. */
export function talksIn(settings: Pick<Settings, 'address' | 'areas'>, conversations: Conversations, files: FileDesk): Talks {
  const { origin, path } = settings.address
  const talks = talksOf({ conversations, files, linkTo: (area, id) => `${origin}${path}/areas/${encodeURIComponent(area)}/chat/${encodeURIComponent(id)}` })
  const isOn = (area: string): boolean => hasFeature(settings, area, 'chat')
  return {
    agents: (area, person) => (isOn(area) ? talks.agents(area, person) : Promise.resolve([])),
    say: (said) => (isOn(said.areaId) ? talks.say(said) : Promise.resolve({ kind: 'refused', message: 'There are no conversations with agents in this area.' })),
    turn: (area, at) => talks.turn(area, at),
  }
}

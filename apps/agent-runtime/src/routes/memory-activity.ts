/**
 * What agents, programs and people have done with the memory of an area lately, and a place to try what an agent would get from it (REM-3, #2167;
 * docs/agents/memory.md, "What was done lately" and "Trying what an agent gets").
 */
import { kindsHiddenFrom, PERIODS } from '@nexgile/agent-runtime/agent-memory'
import { MEMORY_CALLERS, MEMORY_DID } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { Cursor, cursorOf, Id, Search, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { memoryRules } from '../memory-part.ts'
import type { Runtime } from '../runtime.ts'
import { About, aboutOf, FEATURE, FoundBy, FromProgram, OnlyWords, READERS, viewerOf, WeightNow, zoneOf } from './memory-shared.ts'
import { namesIn } from './people.ts'

const LIMIT = 50
/** As many as an agent may ask with (`agent-step/memory-step.ts`). */
const MOST_WORDS = 300
const MOST_VALUE = 300

/** `read`: so many times somebody has looked, however much was found. The others: so many entries. */
const Counts = z.object({ kept: z.number(), read: z.number(), changed: z.number(), deleted: z.number(), refused: z.number() })

/** The agents of the packages in use that have a memory, and by which field of the input they have one for each. */
async function agentsWithMemory({ releases }: Pick<Runtime, 'releases'>, area: string) {
  const packages = await releases.inUseWithState(area, { active: true })
  return packages
    .flatMap(({ digest, pkg: { manifest, agents } }) => Object.values(agents).flatMap(({ id, title, memory }) => (memory ? [{ release: digest, package: manifest.name, agent: id, title, field: memory.about ?? null }] : [])))
    .toSorted((one, other) => one.package.localeCompare(other.package, 'en') || one.agent.localeCompare(other.agent, 'en'))
}

export const memoryActivityRoutes = [
  route({
    id: 'memory.activity',
    method: 'GET',
    path: '/api/v1/areas/:area/memory-activity',
    who: READERS,
    feature: FEATURE,
    summary: 'How often something was kept, read, changed, deleted and refused in the memory of the area: in the last 24 hours by the hour, or in the last 7 or 30 days by the day, and by the agent whose memory it was.',
    query: z.object({ period: z.enum(PERIODS).default('week') }),
    answer: z.object({
      /** Each part of the time with when it began, the oldest first. */
      times: z.array(z.object({ at: Time, counts: Counts })),
      all: Counts,
      /** Both names are empty for what programs have written and read. */
      agents: z.array(z.object({ package: z.string(), agent: z.string(), counts: Counts })),
      /** Of the area. All times of the page stand in it. */
      timeZone: z.string(),
    }),
    async handle({ runtime, area, query: { period } }) {
      const timeZone = zoneOf(runtime, area)
      return { ...(await runtime.memoryCalls.activity(area, period, timeZone)), timeZone }
    },
  }),
  route({
    id: 'memory.calls',
    method: 'GET',
    path: '/api/v1/areas/:area/memory-calls',
    who: READERS,
    feature: FEATURE,
    summary: 'The last calls to the memory of the area, the newest first, 50 at a time, for 35 days: who has done what in which run, and what was found. It keeps no text and no question of its own.',
    query: z.object({
      did: z.enum(MEMORY_DID).optional(),
      by: z.enum(MEMORY_CALLERS).optional(),
      package: Id.optional(),
      agent: Id.optional(),
      after: Cursor.optional(),
      limit: z.coerce.number().int().min(1).max(LIMIT).default(LIMIT),
    }),
    answer: z.object({
      calls: z.array(z.object({
        id: z.string(),
        at: Time,
        /** `runtime`: it has deleted what was past its time, or belonged to a case whose data was deleted. */
        by: z.enum(MEMORY_CALLERS),
        /** The person, or the access key of the program. Null: it was an agent or the Runtime. `name` is null when they are gone. */
        who: z.object({ id: z.string(), name: z.string().nullable() }).nullable(),
        /** Whose memory it is. Both are empty for what programs have written. */
        package: z.string(),
        agent: z.string(),
        /** The run of the agent, and the key of its case. Null: there is none, or its data was deleted. */
        run: z.string().nullable(),
        case: z.string().nullable(),
        /** `known`: it stood there already. `waits`: a person has to say yes. */
        did: z.enum(MEMORY_DID),
        /** Why, such as full for something refused, and unused for something deleted. Empty: there is nothing more to say. */
        why: z.string(),
        /** So many entries. */
        count: z.number(),
        /** The first 20 of them, as they stood there then. `gone`: deleted since. `not_yours`: of a kind that the roles of whoever asks do not see. */
        entries: z.array(z.object({
          is: z.enum(['there', 'gone', 'not_yours']),
          memory: z.string().nullable(), number: z.number().nullable(), version: z.number().nullable(), about: About.nullable(), text: z.string().nullable(), kind: z.string().nullable(),
          /** Whose memory it stands in. Empty: programs have written it, and the agent has read it beside its own. */
          agent: z.string().nullable(),
        })),
      })),
      next: z.string().nullable(),
      /** Of the area. All times of the page stand in it. */
      timeZone: z.string(),
    }),
    async handle({ runtime, area, caller, query: { after, limit, ...of } }) {
      const found = await runtime.memoryCalls.list(area, of, { after: after ?? null, limit }, viewerOf(caller, area))
      const page = found.slice(0, limit)
      const last = page.at(-1)
      const names = await namesIn(runtime, area, page.flatMap(({ by, who }) => (by === 'person' && who !== null ? [who] : [])))
      return {
        calls: page.map(({ id, at, by, who, keyName, package: name, agent, runId, caseKey, did, why, count, entries }) => ({
          id, at, by, who: who === null ? null : { id: who, name: by === 'person' ? (names.get(who) ?? null) : keyName }, package: name, agent, run: runId, case: caseKey, did, why, count,
          entries: entries.map((one) => (one.is === 'there'
            ? { is: one.is, memory: one.memory.id, number: one.number, version: one.version, about: aboutOf(one.memory.about), text: one.text, kind: one.kind, agent: one.memory.agent }
            : { is: one.is, memory: null, number: null, version: null, about: null, text: null, kind: null, agent: null })),
        })),
        next: last && found.length > limit ? cursorOf(last.at, last.id) : null, timeZone: zoneOf(runtime, area),
      }
    },
  }),
  route({
    id: 'memory.agents',
    method: 'GET',
    path: '/api/v1/areas/:area/memory-try',
    who: READERS,
    feature: FEATURE,
    summary: 'The agents of the active packages that have a memory, for a try: `field` is the field of the input that says whose memory it is.',
    answer: z.object({
      agents: z.array(z.object({ package: z.string(), agent: z.string(), title: z.string(), /** Null: one memory for all cases. */ field: z.string().nullable() })),
      /** Of the area. All times of the page stand in it. */
      timeZone: z.string(),
    }),
    async handle({ runtime, area }) {
      return { agents: (await agentsWithMemory(runtime, area)).map(({ release: _, ...agent }) => agent), timeZone: zoneOf(runtime, area) }
    },
  }),
  route({
    id: 'memory.try',
    asks: true,
    method: 'POST',
    path: '/api/v1/areas/:area/memory-try',
    who: READERS,
    feature: FEATURE,
    summary: 'What an agent would get from its memory at this moment for this sentence, in this order, with the score of each entry and with what it does not get because of its rights. Nothing is kept by it, and nothing counts as read.',
    body: z.strictObject({
      package: Id, agent: Id,
      /** Whose memory: the value that stands in `field` of the input of the agent, such as the number of a customer. For an agent with one memory for all cases it is left out. */
      about: Search.max(MOST_VALUE).optional(),
      /** The key of a case. Then what programs have written about this case comes to it, as in its run. */
      case: Id.optional(),
      /** What the agent wants to know. Left out: it gets the newest entries. */
      words: Search.max(MOST_WORDS).optional(),
    }),
    answer: z.object({
      entries: z.array(z.object({
        /** Null: of a kind that the roles of whoever asks do not see. The agent gets it all the same. */
        entry: z.object({
          memory: z.string(), number: z.number(), version: z.number(), text: z.string(), at: Time, kind: z.string().nullable(),
          /** A program has sent it. Null: the agent remembers it by itself. */
          program: FromProgram.pick({ source: true }).nullable(),
        }).nullable(),
        /** By what it was found. Null: nobody has asked for words, or it does not say what was asked, and there was room for it. */
        by: FoundBy.nullable(),
        /** The larger, the earlier: `fits` × `worth` × `age`. */
        score: z.object({ score: z.number(), /** How much it says the same as the words, up to 1. Null: only the weight counts. */ fits: z.number().nullable(), worth: z.number(), age: z.number() }),
        weight: WeightNow.omit({ set: true }).nullable(),
      })),
      /** So many entries this agent may read here. */
      all: z.number(),
      /** Why only words were compared. Null: the meaning was compared, too, or there were no words. */
      without: OnlyWords.nullable(),
      /** What it does not get: it may not have entries of this kind. `kind` is null for those that whoever asks does not see either. */
      leftOut: z.array(z.object({ kind: z.string().nullable(), entries: z.number() })),
    }),
    async handle({ runtime, area, caller, body: { package: name, agent: id, about, case: caseKey, words }, request }) {
      const agent = (await agentsWithMemory(runtime, area)).find((one) => one.package === name && one.agent === id)
      if (!agent) throw new HttpError('not_found', 'No active package of this area has this agent with a memory.')
      if ((agent.field === null) !== (about === undefined)) {
        throw new HttpError('bad_request', 'The request is not right.', { fields: [{ field: 'about', message: agent.field === null ? 'has no meaning here: this agent has one memory for all cases' : `is missing: this agent has a memory for each "${agent.field}"` }] })
      }
      const { entries, all, how, leftOut } = await runtime.agentMemory.tryOut(area, { package: name, agent: id, about: agent.field === null ? null : { field: agent.field, value: about! }, release: agent.release, caseKey: caseKey ?? null }, words ?? null, request.signal)
      const hidden = new Set(kindsHiddenFrom(memoryRules(runtime.settings)(area), viewerOf(caller, area)))
      const isHidden = (kind: string | null): boolean => kind !== null && hidden.has(kind)
      const others = leftOut.filter(({ kind }) => isHidden(kind)).reduce((sum, one) => sum + one.entries, 0)
      return {
        all, without: how?.without ?? null,
        entries: entries.map(({ memory, number, version, text, at, kind, program, by, score, weight }) => ({
          entry: isHidden(kind) ? null : { memory, number, version, text, at: new Date(at), kind, program: program ? { source: program.source } : null },
          by, score, weight: isHidden(kind) ? null : weight,
        })),
        leftOut: [...leftOut.filter(({ kind }) => !isHidden(kind)), ...(others > 0 ? [{ kind: null, entries: others }] : [])],
      }
    },
  }),
]

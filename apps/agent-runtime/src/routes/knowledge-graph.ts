/**
 * Where the facts of a knowledge base lie (KNW-4, #2158): only in the database of the Runtime, or in a Neo4j of the customer, too. An administrator says
 * it, because everybody who may read in that database sees every fact in it; and they say what agents may see of a graph that was there before.
 * Whoever decides about facts also says what becomes of something that was changed over there. docs/agents/knowledge-facts.md is the page.
 */
import { partsOf } from '@nexgile/agent-runtime/connectors'
import { graphFields, NEO4J } from '@nexgile/agent-runtime/connectors/fact-graph'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { type DifferenceView, graphNames, type TriedGraph } from '@nexgile/agent-runtime/knowledge-facts'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { settingRefusal } from './area-settings.ts'
import { asInTheRequest, Fields, onlyInFile, Part, Settings, ShownSettings, shownSettings, ToSave, WasSaved, wrongSecret } from './connections.ts'
import { asked, at, cursor, Fact, factsOf, GraphState, nextOf, Number } from './knowledge-facts.ts'
import { BasePath, type Context, ONE, who } from './knowledge-bases.ts'
import { personOf } from './people.ts'

const GRAPH = `${ONE}/graph`
const feature = 'knowledge_facts' as const
const administrators = { kind: 'roles', roles: ['administrator'], people: true } as const
/** The database has answered a moment ago. */
const LOOK_MS = 10_000

const Named = z.array(z.object({ id: z.string(), title: z.string(), /** What it is called over there behind the prefix, when nobody has chosen another name. */ usual: z.string() }))
const State = z.object({
  state: GraphState,
  /** When it came into this state. */
  since: Time.nullable(),
  /** That lie over there now. */
  facts: z.int(),
  things: z.int(),
  /** Facts that are to lie there. */
  wanted: z.int(),
  /** What has changed here and is not over there yet. */
  waiting: z.int(),
  /** Changed over there by somebody else. Until a person has decided, questions are answered from the database of the Runtime. */
  differences: z.int(),
  /** The last thing that did not work. Null: it works. */
  problem: z.string().nullable(),
  /** When each fact over there was compared with the one here for the last time. */
  comparedAt: Time.nullable(),
})
const Tried = z.object({
  /** It can be kept like this. */
  ok: z.boolean(),
  /** Why not: what the database or the way there said. */
  code: z.string().nullable(),
  message: z.string().nullable(),
  /** Two nodes with a relation were written there, read, and taken away again. Null: no facts are to lie there, or it did not work. */
  wrote: z.object({ ms: z.int() }).nullable(),
  /** Of a graph that is there already. Null: nothing of one was asked for, or it did not work. */
  read: z
    .object({
      kinds: z.array(
        z.object({
          id: z.string(),
          nodes: z.int(),
          /** So many of them have a name. */
          named: z.int(),
          /** Up to three of those names. */
          names: z.array(z.string()),
          /** Without an index over the names, each question goes over all of these nodes. */
          hasIndex: z.boolean(),
          /** With `same_as`: so many of the things of the knowledge base are known there by their name, of so many that were looked for. */
          same: z.object({ known: z.int(), asked: z.int() }).nullable(),
        }),
      ),
      links: z.array(z.object({ id: z.string(), relations: z.int() })),
    })
    .nullable(),
})
const There = z.object({
  ok: z.boolean(),
  code: z.string().nullable(),
  message: z.string().nullable(),
  /** Null: it said nothing. */
  there: z
    .object({
      /** What the facts of the Runtime have there is left out. */
      labels: z.array(z.object({ label: z.string(), nodes: z.int(), /** The ones that most of its nodes have come first. */ properties: z.array(z.object({ name: z.string(), /** Its values are texts or whole numbers, so it can be a name. */ isName: z.boolean() })) })),
      types: z.array(z.object({ type: z.string(), relations: z.int(), /** Between nodes with these labels, the most frequent first. */ between: z.array(z.object({ from: z.string(), to: z.string() })), properties: z.array(z.string()) })),
      /** False: there are more than stand here. */
      isWhole: z.boolean(),
    })
    .nullable(),
})
const ToTry = z.strictObject({
  settings: Settings.refine((settings) => !Object.hasOwn(settings, 'base'), 'must not name "base": the address says which knowledge base it is'),
  secret: ToSave.shape.secret,
  named: ToSave.shape.named,
  replaces: ToSave.shape.replaces,
})

const What = z.enum(['thing', 'fact'])
const DifferenceKind = z.enum(['gone', 'changed', 'held'])
const Difference = z.object({
  /** `thing`: a node. `fact`: a relation. */
  what: What,
  id: z.string(),
  /** `gone`: it is not there any more. `changed`: it says something else. `held`: it is to go, and relations of somebody else still lead to it. */
  kind: DifferenceKind,
  seenAt: Time,
  thing: z.object({ id: z.string(), kind: z.string(), name: z.string() }).nullable(),
  fact: Fact.nullable(),
  /** Of a node that is gone: so many facts went with it. */
  facts: z.int(),
  /** Each value that is another one there. Null: it is not there any more. It comes from outside. */
  changed: z.array(z.object({ name: z.string(), there: z.string().nullable() })),
  held: z.object({ /** What the node is called there. */ name: z.string().nullable(), by: z.array(z.string()), relations: z.int() }).nullable(),
  /** False: only what stands in the documents counts, so it can only be put back. */
  mayTakeOver: z.boolean(),
})

/** The base has to be there. */
async function hasBase(ctx: Context): Promise<void> {
  await asked(ctx.runtime.bases.get(...at(ctx)))
}
/** And the area has to let pages say where its connections lead. */
async function mayConnect(ctx: Context): Promise<void> {
  await hasBase(ctx)
  if (!hasFeature(ctx.runtime.settings, ctx.area, 'settings')) throw onlyInFile()
}
const notUsable = ({ message }: TriedGraph): HttpError =>
  new HttpError('conflict', `Nothing was kept, because the test of this database went wrong. ${message ?? ''}`.trimEnd(), { reason: 'test_failed', fields: [{ field: 'settings', message: message ?? 'does not work' }] })

async function differencesOf(ctx: Context, all: readonly DifferenceView[]): Promise<Array<z.input<typeof Difference>>> {
  const facts = new Map((await factsOf(ctx, all.flatMap(({ fact }) => fact ?? []))).map((fact) => [fact.id, fact]))
  return all.map(({ fact, ...one }) => ({ ...one, fact: fact && facts.get(fact.id)! }))
}

export const knowledgeGraphRoutes = [
  route({
    id: 'knowledge_facts.graph',
    method: 'GET',
    path: GRAPH,
    who: administrators,
    feature,
    summary: 'Where the facts of a knowledge base lie, for the page that connects a Neo4j of the customer: what is connected now, how far the facts are over there, and what the kinds and links are called there. No secret is in the answer.',
    params: BasePath,
    answer: z.object({
      /** The name of its connection, also when there is none yet. */
      connection: z.string(),
      /** Null: the facts lie only in the database of the Runtime. */
      now: ShownSettings.nullable(),
      /** Null: no facts lie over there. */
      state: State.nullable(),
      /** Why no page can say it. `only_in_file`: the area names its connections in the settings file alone. */
      whyNot: z.enum(['only_in_file']).nullable(),
      /** What a person says about the database itself. */
      fields: Fields,
      /** What a person gives as the secret. */
      parts: z.array(Part),
      /** The approved ones. */
      kinds: Named,
      links: Named,
      title: z.string(),
    }),
    errors: ['conflict'],
    async handle(ctx) {
      const { runtime, area, params: { base } } = ctx
      const { map } = await asked(runtime.facts.view(...at(ctx)))
      const connection = runtime.graphDesk.nameOf(area, base)
      const now = await shownSettings(runtime, area, connection)
      const usual = graphNames(map, { prefix: '' })
      return {
        connection, now: now?.kind === 'graph' ? now : null, state: await runtime.graphDesk.now(area, base), whyNot: hasFeature(runtime.settings, area, 'settings') ? null : ('only_in_file' as const),
        fields: graphFields(), parts: partsOf({ kind: 'graph', settings: {} }), title: NEO4J,
        kinds: map.kinds.map(({ id, title }) => ({ id, title, usual: usual.kinds[id]! })), links: map.links.map(({ id, title }) => ({ id, title, usual: usual.links[id]! })),
      }
    },
  }),
  route({
    id: 'knowledge_facts.test_graph',
    method: 'POST',
    path: `${GRAPH}/test`,
    who: administrators,
    feature,
    summary: 'Tries a Neo4j of the customer with settings and a secret that are not saved yet. With `keeps`, it writes two nodes and a relation with labels of their own, reads them, and takes them away again. With `reads`, it counts the nodes and relations that agents would see, and names up to three of each. Nothing else over there is changed, and nothing is kept.',
    params: BasePath,
    body: ToTry,
    errors: ['conflict', 'too_large'],
    answer: Tried,
    async handle(ctx) {
      const { runtime, area, caller, params: { base }, body } = ctx
      await mayConnect(ctx)
      const by = personOf(caller).id
      const answer = await runtime.graphDesk.test(area, base, { ...body, settings: body.settings as JsonObject, by })
      if (answer.kind === 'wrong_secret') throw wrongSecret(answer.field, answer.message)
      if (answer.kind === 'refused') throw asInTheRequest(settingRefusal(answer))
      const { ok, code } = answer.test
      runtime.log.info('fact_graph_tested', { area, base, by, ok, ...(code !== null && { code }) })
      return answer.test
    },
  }),
  route({
    id: 'knowledge_facts.look_at_graph',
    method: 'POST',
    path: `${GRAPH}/there`,
    who: administrators,
    feature,
    summary: 'Which labels, relations and properties an account sees in a Neo4j of the customer, with settings and a secret that are not saved yet, so that a person can choose what agents may see. No value of any node is in the answer, and nothing is kept.',
    params: BasePath,
    body: ToTry,
    errors: ['conflict', 'too_large'],
    answer: There,
    async handle(ctx) {
      const { runtime, area, caller, params: { base }, body } = ctx
      await mayConnect(ctx)
      const by = personOf(caller).id
      const answer = await runtime.graphDesk.there(area, base, { ...body, settings: body.settings as JsonObject, by })
      if (answer.kind === 'wrong_secret') throw wrongSecret(answer.field, answer.message)
      if (answer.kind === 'refused') throw asInTheRequest(settingRefusal(answer))
      const { ok, code, there } = answer.seen
      runtime.log.info('fact_graph_looked_at', { area, base, by, ok, labels: there?.labels.length ?? 0, types: there?.types.length ?? 0, ...(code !== null && { code }) })
      return answer.seen
    },
  }),
  route({
    id: 'knowledge_facts.save_graph',
    method: 'PUT',
    path: GRAPH,
    who: administrators,
    feature,
    summary: 'From now on the facts of the knowledge base also lie in this Neo4j (`keeps`), or agents ask what is opened of the graph that is there (`reads`), or both. It is tested first, and kept only when that went well. It is a change of the setting `connections.<name>` with its rules: where there is such a connection already, another database, letting facts lie there and opening more of a graph need a second administrator. The facts are written in the background, and questions are answered from the database of the Runtime until all of them are there. The way back is `knowledge_facts.take_graph_away`.',
    params: BasePath,
    body: ToTry.extend({ secretEndsAt: ToSave.shape.secretEndsAt, reason: ToSave.shape.reason }),
    errors: ['conflict', 'too_large'],
    answer: WasSaved,
    async handle(ctx) {
      const { runtime, area, caller, params: { base }, body: { secretEndsAt = null, ...body } } = ctx
      await mayConnect(ctx)
      const by = personOf(caller).id
      const answer = await runtime.graphDesk.save(area, base, { ...body, settings: body.settings as JsonObject, secretEndsAt, by })
      if (answer.kind === 'goes') throw new HttpError('conflict', 'The facts are being taken away over there. Wait until that is done, and then connect the database again.', { reason: 'goes' })
      if (answer.kind === 'lies_elsewhere') throw new HttpError('conflict', 'The facts lie in another database, and nobody would find them there any more. Bring them back here first, and then connect the new one.', { reason: 'lies_elsewhere' })
      if (answer.kind === 'wrong_secret') throw wrongSecret(answer.field, answer.message)
      if (answer.kind === 'refused') throw asInTheRequest(settingRefusal(answer))
      if (answer.kind === 'not_usable') throw notUsable(answer.test)
      const { number, proposal, secret } = answer.saved
      runtime.log.info('fact_graph_saved', { area, base, by, waits: proposal !== null, secret })
      // the list of the connections says from the beginning how it stands
      if (proposal === null && secret !== 'missing') {
        const connection = runtime.graphDesk.nameOf(area, base)
        await runtime.repairs.tested({ areaId: area, connection }, by, () => runtime.connectors.test({ areaId: area, connection, forPerson: null, signal: AbortSignal.timeout(LOOK_MS) }))
      }
      return { state: proposal === null ? ('changed' as const) : ('waits' as const), number, proposal, secret }
    },
  }),
  route({
    id: 'knowledge_facts.take_graph_away',
    method: 'POST',
    path: `${GRAPH}/take-away`,
    who: administrators,
    feature,
    summary: 'From now on the facts lie only in the database of the Runtime again, and questions are answered there at once. What the Runtime has written into the Neo4j is taken away first, in the background, and then the connection goes with its secret. Nodes and relations of the customer stay as they are. When that database does not answer any more, `leave` says that ours stay there.',
    params: BasePath,
    body: z.strictObject({ replaces: ToSave.shape.replaces, reason: ToSave.shape.reason, /** What the Runtime has written stays over there, where somebody has to delete it. */ leave: z.boolean().default(false) }),
    errors: ['conflict'],
    answer: z.object({
      /** `goes`: what lies over there is being taken away. `waits`: another administrator has to agree first, and nothing holds yet. */
      state: z.enum(['changed', 'goes', 'waits']),
      proposal: z.string().nullable(),
    }),
    async handle(ctx) {
      const { runtime, area, caller, params: { base }, body: { replaces, reason, leave } } = ctx
      await mayConnect(ctx)
      const by = personOf(caller).id
      const answer = await runtime.graphDesk.takeAway(area, base, { replaces, reason, leave, by })
      if (answer.kind === 'not_there') throw new HttpError('conflict', 'The facts of this knowledge base lie only in the database of the Runtime already.', { reason: 'unchanged' })
      if (answer.kind === 'only_in_file') throw onlyInFile()
      if (answer.kind === 'refused') throw settingRefusal(answer)
      runtime.log.info('fact_graph_goes', { area, base, by, how: answer.kind })
      return { state: answer.kind === 'gone' ? ('changed' as const) : answer.kind, proposal: answer.kind === 'waits' ? answer.proposal : null }
    },
  }),

  // ── What is changed over there ─────────────────────────────────────────────
  route({
    id: 'knowledge_facts.differences',
    method: 'GET',
    path: `${GRAPH}/differences`,
    who,
    feature,
    summary: 'What somebody has changed in the Neo4j where the facts of a knowledge base lie: nodes and relations of ours that are gone or that say something else, the oldest first. Only those whose documents this person may read. Nodes and relations of the customer are never in it.',
    params: BasePath,
    query: z.object({ /** `next` of the page before. */ after: cursor(z.strictObject({ at: z.iso.datetime(), what: What, id: Number })).optional() }),
    answer: z.object({ differences: z.array(Difference), /** Others that this person may not see. */ hidden: z.int(), next: z.string().nullable() }),
    async handle(ctx) {
      const [area, asker, base] = at(ctx)
      const { after } = ctx.query
      const { differences, hidden, next } = await asked(ctx.runtime.factsChangedThere.differences(area, asker, base, after ? { ...after, at: new Date(after.at) } : null))
      return { differences: await differencesOf(ctx, differences), hidden, next: nextOf(next && { ...next, at: next.at.toISOString() }) }
    },
  }),
  route({
    id: 'knowledge_facts.settle_differences',
    method: 'POST',
    path: `${GRAPH}/differences/decisions`,
    who: { kind: 'any_role', people: true },
    feature,
    summary: 'A person says what becomes of something that was changed over there. `put_back`: it is written there again as it stands here. `take_over`: a thing that is gone there loses its facts here, as if this person had refused them, and a new name is taken over. What stands in a document is never changed. For whoever decides about facts; a program cannot do it.',
    params: BasePath,
    body: z.strictObject({ those: z.array(z.strictObject({ what: What, id: Number, /** As the caller has seen it. When it is another one by now, nothing is done with it. */ kind: DifferenceKind })).min(1).max(200), does: z.enum(['take_over', 'put_back']) }),
    answer: z.object({ settled: z.int() }),
    errors: ['conflict'],
    handle: (ctx) => asked(ctx.runtime.factsChangedThere.decide(...at(ctx), ctx.body.those, ctx.body.does)),
  }),
]

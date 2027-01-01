/**
 * Where a knowledge base is searched (KBS-7, #2000): in the database of the Runtime, or in an index that the company has already. An administrator
 * says it, because the index then decides who sees which part. docs/agents/company-index.md is the page.
 */
import { DOES, indexForms, STORE_NAMES, WAYS } from '@nexgile/agent-runtime/connectors/company-index'
import { connectionForms, partsOf } from '@nexgile/agent-runtime/connectors'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { readerOf } from '@nexgile/agent-runtime/knowledge-bases'
import { OUR_FIELDS } from '@nexgile/agent-runtime/search'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { IndexTest } from '../index-desk.ts'
import type { Runtime } from '../runtime.ts'
import { asInTheRequest, ConnectionForms, onlyInFile, Part, Fields, Settings, ShownSettings, shownSettings, ToSave, WasSaved, wrongSecret } from './connections.ts'
import { settingRefusal } from './area-settings.ts'
import { asked, askerOf, at, BasePath, type Context, ONE } from './knowledge-bases.ts'
import { personOf } from './people.ts'

const INDEX = `${ONE}/index`
const feature = 'outside_index' as const
const administrators = { kind: 'roles', roles: ['administrator'], people: true } as const
/** The store has answered a moment ago. */
const LOOK_MS = 10_000
const KINDS = ['text', 'texts', 'number', 'day', 'yes', 'vector', 'other', 'unknown'] as const
const Kind = z.enum(KINDS)
const RightsIn = z.enum(['groups', 'emails', 'roles'])

const Of = z.enum(['files', 'website', 'rows'])
const Test = z.object({
  /** It can be kept like this. */
  ok: z.boolean(),
  /** Why not: `no_text`, `fields`, `other_model`, `finds_nothing` or `nothing_to_compare`, or what the store or the way there said. */
  code: z.string().nullable(),
  message: z.string().nullable(),
  /** Null: nobody got so far that the index said something about itself. */
  found: z
    .object({
      /** Null: the store does not say it. */
      parts: z.number().nullable(),
      /** How many documents its parts belong to. Null: the store does not say it. */
      documents: z.number().nullable(),
      /** What they come from: documents that were read, pages of the web, or a table. Null: the store does not say it. */
      of: Of.nullable(),
      /** The store shows each person only what they may see there. */
      isPersonal: z.boolean(),
      /** What works otherwise than in the database of the Runtime. `text`: whole sentences, and `code` for whoever says it in other words. */
      notes: z.array(z.object({ code: z.string(), text: z.string() })),
      /** Up to three of its documents by their titles, only of those that this person may see. */
      examples: z.array(z.object({ title: z.string(), /** Such as `Page 3`. */ place: z.string().nullable() })),
      /** All fields of the index, for whoever matches them. */
      fields: z.array(z.object({ name: z.string(), kind: Kind, /** Of a vector, how many numbers it has. */ size: z.number().nullable() })),
      /** So many parts were read. Nothing of what stands in them is in this answer but the titles in `examples`. */
      read: z.int(),
      matched: z.array(
        z.object({
          ours: z.enum(OUR_FIELDS),
          /** As the settings say it, or the one that is most likely meant when they name none at all. Null: none. */
          field: z.string().nullable(),
          kind: Kind.nullable(),
          size: z.number().nullable(),
          /** So many of the parts that were read have something in it. */
          filled: z.int(),
          /** What is not right with it. See `problem` in docs/agents/company-index.md. */
          problem: z.enum(['not_there', 'other_kind', 'not_found_by', 'hidden', 'other_size', 'no_words', 'no_address', 'no_time', 'empty']).nullable(),
          /** The index can be used like this. */
          isUsable: z.boolean(),
        }),
      ),
      /** What most likely stands in the field of the rights. Null: no field is named. */
      rights: RightsIn.nullable(),
      /** Of the different groups, addresses or roles that stand in the parts, how many somebody has who works in this area. */
      readers: z.object({ read: z.int(), known: z.int() }).nullable(),
      /** `words`: whether the store looks for words, and `ranked` when it says which part fits best. */
      can: z.object({ words: z.enum(['ranked', 'found']).nullable(), meaning: z.boolean(), /** It takes the whole question, and puts what it finds in an order of its own. */ question: z.boolean() }),
      /** Whether the model makes the same vectors as the one that filled the index. Null: no vectors are compared. */
      model: z
        .object({
          /** Null: the area has no such model. */
          name: z.string().nullable(),
          size: z.number().nullable(),
          problem: z.enum(['no_model', 'away', 'stopped', 'late', 'kept', 'no_vector']).nullable(),
          /** So many parts were looked for by their own text, and so many of them were found. */
          tried: z.int(),
          found: z.int(),
          /** Null: nobody can say. */
          fits: z.boolean().nullable(),
        })
        .nullable(),
      /** Some of the parts were searched as a person would do it. */
      questions: z.object({ asked: z.int(), found: z.int(), ms: z.number().nullable() }),
    })
    .nullable(),
  /** With `use: write`: a small index was made, three vectors were written, found, and taken out, and the index was deleted. Null: that did not work, or was not asked for. */
  wrote: z.object({ /** For all of it. */ ms: z.int(), /** Until a search found what was written. */ foundAfterMs: z.int().nullable() }).nullable(),
  /** After a test that went well: rights of the account that the Runtime does not need here, in the words of the vendor. Null: the store does not say it. */
  tooMuch: z.array(z.string()).nullable(),
})

const There = z.object({
  ok: z.boolean(),
  /** Why the store said nothing, as in the answer of a test. */
  code: z.string().nullable(),
  message: z.string().nullable(),
  there: z.array(z.object({ /** As the settings write it. */ index: z.string(), /** What people call it there. */ title: z.string(), of: Of.nullable(), /** Null: the store says it only about a single one, or never. */ documents: z.number().nullable(), parts: z.number().nullable() })),
  /** False: there are more than stand here. */
  isWhole: z.boolean(),
})

const Doing = z.object({ words: z.enum(DOES), meaning: z.enum(DOES), /** By the conditions of a search. */ filter: z.enum(DOES), /** Leaves out what a person may not see. */ rights: z.enum(DOES) })

/** The index that a base keeps for itself in a store of the company. */
const Own = z.object({
  /** `empty`: no document has a vector yet. `begins`: the store is asked to make it. `fills`: the base is searched in the database of the Runtime until all is there. `settles`: all is written, and the store needs its time until a search finds it. `ready`: searches ask it. `classed`: a document has a class of information that may not lie there, so the index is taken away. */
  state: z.enum(['empty', 'begins', 'fills', 'settles', 'ready', 'classed']),
  /** That it has in the store. */
  name: z.string().nullable(),
  /** When it came into this state. */
  since: Time.nullable(),
  documents: z.int(),
  parts: z.int(),
  /** Documents that still have to be written there. */
  waiting: z.int(),
  /** The last thing that did not work. Null: it works. */
  problem: z.string().nullable(),
})

const ToTry = z.strictObject({
  /** As the settings file writes them, and without `base`. A test may leave out `fields`, `rights` and `open_to_all`: the likeliest ones are looked for then. */
  settings: Settings.refine((settings) => !Object.hasOwn(settings, 'base'), 'must not name "base": the address says which knowledge base it is'),
  secret: ToSave.shape.secret,
  named: ToSave.shape.named,
  replaces: ToSave.shape.replaces,
})

const hasDocuments = (): HttpError =>
  new HttpError('conflict', 'This knowledge base has documents or sources of its own, and nobody would find them any more. Take them out first, or make another knowledge base for the index.', { reason: 'has_documents' })
const notUsable = ({ code, message }: IndexTest): HttpError =>
  new HttpError('conflict', `Nothing was kept, because the test of this index went wrong. ${message ?? ''}`.trimEnd(), { reason: code !== null && ['no_text', 'fields', 'other_model', 'finds_nothing', 'nothing_to_compare'].includes(code) ? code : 'test_failed', fields: [{ field: 'settings', message: message ?? 'does not work' }] })

/** The base has to be there. The part belongs to the knowledge bases, and without them there is nothing at this address. */
async function hasBase(ctx: Context): Promise<void> {
  if (!hasFeature(ctx.runtime.settings, ctx.area, 'knowledge')) throw new HttpError('not_found', 'An index for a knowledge base needs the part "knowledge" beside "outside_index" in this area.')
  await asked(ctx.runtime.bases.get(...at(ctx)))
}
/** And the area has to let pages say where its connections lead. */
async function mayConnect(ctx: Context): Promise<void> {
  await hasBase(ctx)
  if (!hasFeature(ctx.runtime.settings, ctx.area, 'settings')) throw onlyInFile()
}

const away = (message: string): HttpError =>
  new HttpError('unavailable', `${message} The index of this knowledge base is still there, so nothing was changed. Try again later, or say that it stays there: then somebody has to delete it in the store.`, { reason: 'index_away' })

/** Which models could have made the vectors: the one of the area, and what it has connections for. */
function modelsOf(runtime: Runtime, area: string): { area: string | null; connections: string[] } {
  return { area: runtime.search.models.of(area)?.model.name ?? null, connections: runtime.search.connectionsOf(area) }
}

export const knowledgeIndexRoutes = [
  route({
    id: 'knowledge_bases.index',
    method: 'GET',
    path: INDEX,
    who: administrators,
    feature,
    summary: 'Where a knowledge base is searched, for the page that connects an index of the company: what is connected now, the stores with what each of them asks for, and the models that can have made the vectors. No secret is in the answer.',
    params: BasePath,
    answer: z.object({
      /** The name of its connection, also when there is none yet. */
      connection: z.string(),
      /** Null: the database of the Runtime. */
      now: ShownSettings.nullable(),
      /** How far the index is that the base writes itself. Null: it writes none. */
      own: Own.nullable(),
      /** Why no index of the company can be read. `has_documents`: the base has some of its own, and can write them into an index. `only_in_file`: the area names its connections in the settings file alone. */
      whyNot: z.enum(['has_documents', 'only_in_file']).nullable(),
      /** That it has here. */
      documents: z.int(),
      stores: z.array(
        z.object({
          store: z.enum(STORE_NAMES),
          title: z.string(),
          /** An address or a machine as its owner finds it. */
          example: z.string(),
          /** The name with which AWS signs for it, as nearly everybody has it. Null: it is not one of AWS. */
          signsAs: z.string().nullable(),
          /** It was tried with a made-up service, and by nobody with an account yet. */
          isOnlyMadeUp: z.boolean(),
          /** The Runtime can make an index of its own there. */
          writes: z.boolean(),
          /** Who does what: the store itself (`there`), the Runtime because the store cannot (`here`), or nobody (`no`). `read`: with an index that is there already. `write`: with one that the Runtime makes, whose older one answers until the new one is whole. */
          does: z.object({ read: Doing, write: Doing.nullable() }),
          /** It says which indexes it has: `knowledge_bases.list_indexes`. */
          lists: z.boolean(),
          /** It can be asked in the name of each person: `ask_as_person`. */
          asPerson: z.boolean(),
          byQuestion: z.boolean(),
          texts: z.enum(['may', 'must']).nullable(),
          fields: Fields,
          /** The usual one first. */
          signIn: z.array(z.object({ way: z.enum(WAYS), /** The settings name the account as `user`. */ hasUser: z.boolean(), /** What stands behind the name of the way. */ fields: Fields, /** What a person gives as its secret. */ parts: z.array(Part) })),
        }),
      ),
      /** What Microsoft Entra is in the settings of the way `oauth`. */
      entra: ConnectionForms.shape.entra,
      models: z.object({ /** The one with which this area makes vectors. Null: it has none. */ area: z.string().nullable(), /** The connections to models of the area that can make vectors. */ connections: z.array(z.string()) }),
    }),
    async handle(ctx) {
      const { runtime, area, params: { base } } = ctx
      await hasBase(ctx)
      const connection = runtime.indexDesk.nameOf(area, base)
      const now = await shownSettings(runtime, area, connection)
      const documents = await runtime.indexDesk.ownDocuments(area, base)
      return {
        connection, now: now?.kind === 'index' ? now : null, documents, own: await runtime.indexDesk.own(area, base),
        whyNot: !hasFeature(runtime.settings, area, 'settings') ? 'only_in_file' as const : documents > 0 ? 'has_documents' as const : null,
        stores: indexForms().map(({ signIn, ...form }) => ({ ...form, signIn: signIn.map((one) => ({ ...one, parts: partsOf({ kind: 'index', settings: { store: form.store, sign_in: one.fields.length > 0 ? { [one.way]: {} } : one.way } }) })) })),
        entra: connectionForms().entra,
        models: modelsOf(runtime, area),
      }
    },
  }),
  route({
    id: 'knowledge_bases.test_index',
    method: 'POST',
    path: `${INDEX}/test`,
    who: administrators,
    feature,
    summary: 'Looks at an index of the company with settings and a secret that are not saved yet: how many parts it has, which field is which, whether the model of the area made its vectors, and whether three questions find something. It reads ten parts, names up to three of them by their titles, and changes nothing there. With `use: write`, it makes a small index of its own, writes three made-up vectors into it, looks for them, and deletes it again. Nothing is kept.',
    params: BasePath,
    body: ToTry,
    errors: ['conflict', 'too_large'],
    answer: Test,
    async handle(ctx) {
      const { runtime, area, caller, params: { base }, body } = ctx
      await mayConnect(ctx)
      const by = personOf(caller).id
      const answer = await runtime.indexDesk.test(area, base, { ...body, settings: body.settings as JsonObject, by, reader: readerOf(askerOf(caller, area)) })
      if (answer.kind === 'has_documents') throw hasDocuments()
      if (answer.kind === 'wrong_secret') throw wrongSecret(answer.field, answer.message)
      if (answer.kind === 'refused') throw asInTheRequest(settingRefusal(answer))
      const { ok, code } = answer.test
      runtime.log.info('index_tested', { area, base, by, ok, ...(code !== null && { code }) })
      return answer.test
    },
  }),
  route({
    id: 'knowledge_bases.list_indexes',
    method: 'POST',
    path: `${INDEX}/there`,
    who: administrators,
    feature,
    summary: 'Which indexes an account sees in a store of the company, with settings and a secret that are not saved yet, so that a person can choose one in place of writing its name. Only for a store that says it (`lists`). Nothing in them is read, and nothing is kept.',
    params: BasePath,
    body: ToTry,
    errors: ['conflict', 'too_large'],
    answer: There,
    async handle(ctx) {
      const { runtime, area, caller, params: { base }, body } = ctx
      await mayConnect(ctx)
      const by = personOf(caller).id
      const answer = await runtime.indexDesk.there(area, base, { ...body, settings: body.settings as JsonObject, by, reader: readerOf(askerOf(caller, area)) })
      if (answer.kind === 'has_documents') throw hasDocuments()
      if (answer.kind === 'wrong_secret') throw wrongSecret(answer.field, answer.message)
      if (answer.kind === 'refused') throw asInTheRequest(settingRefusal(answer))
      const { ok, code, there } = answer.seen
      runtime.log.info('indexes_listed', { area, base, by, ok, there: there.length, ...(code !== null && { code }) })
      return answer.seen
    },
  }),
  route({
    id: 'knowledge_bases.save_index',
    method: 'PUT',
    path: INDEX,
    who: administrators,
    feature,
    summary: 'From now on the knowledge base is searched in this index of the company, by agents and by people. It is tested first, and kept only when a search finds something in it. It is a change of the setting `connections.<name>` with its rules: another place, another field for the rights, or opening it to all needs a second administrator. With `use: write` the documents stay where they are, and their vectors are written into an index that the Runtime makes there. The way back is `knowledge_bases.take_index_away`.',
    params: BasePath,
    body: ToTry.extend({ secretEndsAt: ToSave.shape.secretEndsAt, /** The store is there for tests: "Check everything" (`proofs.begin`) may make an index of its own in it. */ test: ToSave.shape.test.default(false), reason: ToSave.shape.reason }),
    errors: ['conflict', 'too_large'],
    answer: WasSaved,
    async handle(ctx) {
      const { runtime, area, caller, params: { base }, body: { secretEndsAt = null, ...body } } = ctx
      await mayConnect(ctx)
      const by = personOf(caller).id
      const answer = await runtime.indexDesk.save(area, base, { ...body, settings: body.settings as JsonObject, secretEndsAt, by, reader: readerOf(askerOf(caller, area)) })
      if (answer.kind === 'has_documents') throw hasDocuments()
      if (answer.kind === 'wrong_secret') throw wrongSecret(answer.field, answer.message)
      if (answer.kind === 'refused') throw asInTheRequest(settingRefusal(answer))
      if (answer.kind === 'not_usable') throw notUsable(answer.test)
      const { number, proposal, secret } = answer.saved
      runtime.log.info('index_saved', { area, base, by, waits: proposal !== null, secret })
      // the list of the connections says from the beginning how it stands
      if (proposal === null && secret !== 'missing') {
        const connection = runtime.indexDesk.nameOf(area, base)
        await runtime.repairs.tested({ areaId: area, connection }, by, () => runtime.connectors.test({ areaId: area, connection, forPerson: null, signal: AbortSignal.timeout(LOOK_MS) }))
      }
      return { state: proposal === null ? 'changed' as const : 'waits' as const, number, proposal, secret }
    },
  }),
  route({
    id: 'knowledge_bases.take_index_away',
    method: 'POST',
    path: `${INDEX}/take-away`,
    who: administrators,
    feature,
    summary: 'From now on the knowledge base is searched in the database of the Runtime again, and the connection goes with its secret. An index of the company stays as it is. One that the Runtime has made is deleted in the store first. When the store does not answer, nothing changes, unless `leave` says that the index stays there.',
    params: BasePath,
    body: z.strictObject({ replaces: ToSave.shape.replaces, reason: ToSave.shape.reason, /** An index that the Runtime has made stays in the store, where somebody has to delete it. */ leave: z.boolean().default(false) }),
    errors: ['conflict', 'unavailable'],
    answer: z.object({
      /** `waits`: another administrator has to agree first, and nothing holds yet. */
      state: z.enum(['changed', 'waits']),
      proposal: z.string().nullable(),
      /** Indexes that were deleted in the store. */
      dropped: z.int(),
    }),
    async handle(ctx) {
      const { runtime, area, caller, params: { base }, body: { replaces, reason, leave } } = ctx
      await mayConnect(ctx)
      const by = personOf(caller).id
      const answer = await runtime.indexDesk.takeAway(area, base, { replaces, reason, leave, by })
      if (answer.kind === 'not_there') throw new HttpError('conflict', 'This knowledge base is searched in the database of the Runtime already.', { reason: 'unchanged' })
      if (answer.kind === 'only_in_file') throw onlyInFile()
      if (answer.kind === 'away') throw away(answer.message)
      if (answer.kind === 'refused') throw settingRefusal(answer)
      runtime.log.info('index_taken_away', { area, base, by, waits: answer.kind === 'waits' })
      return answer.kind === 'waits' ? { state: 'waits' as const, proposal: answer.proposal, dropped: 0 } : { state: 'changed' as const, proposal: null, dropped: answer.dropped }
    },
  }),
]

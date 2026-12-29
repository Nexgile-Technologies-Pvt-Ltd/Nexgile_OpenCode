/**
 * Where a knowledge base is searched (KBS-7, #2000): in the database of the Runtime, or in an index that the company has already. An administrator
 * says it, because the index then decides who sees which part. docs/agents/company-index.md is the page.
 */
import { indexForms, STORE_NAMES, WAYS } from '@nexgile/agent-runtime/connectors/company-index'
import { partsOf } from '@nexgile/agent-runtime/connectors'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { OUR_FIELDS } from '@nexgile/agent-runtime/search'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { route } from '../http/routes.ts'
import type { IndexTest } from '../index-desk.ts'
import type { Runtime } from '../runtime.ts'
import { asInTheRequest, onlyInFile, Part, Fields, Settings, ShownSettings, shownSettings, ToSave, WasSaved, wrongSecret } from './connections.ts'
import { settingRefusal } from './area-settings.ts'
import { asked, at, BasePath, type Context, feature, ONE } from './knowledge-bases.ts'
import { personOf } from './people.ts'

const INDEX = `${ONE}/index`
const administrators = { kind: 'roles', roles: ['administrator'], people: true } as const
const KINDS = ['text', 'texts', 'number', 'day', 'yes', 'vector', 'other', 'unknown'] as const
const Kind = z.enum(KINDS)
const RightsIn = z.enum(['groups', 'emails', 'roles'])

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
      /** All fields of the index, for whoever matches them. */
      fields: z.array(z.object({ name: z.string(), kind: Kind, /** Of a vector, how many numbers it has. */ size: z.number().nullable() })),
      /** So many parts were read. Nothing of what stands in them is in this answer. */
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
      can: z.object({ words: z.enum(['ranked', 'found']).nullable(), meaning: z.boolean() }),
      /** Whether the model makes the same vectors as the one that filled the index. Null: no vectors are compared. */
      model: z
        .object({
          /** Null: the area has no such model. */
          name: z.string().nullable(),
          size: z.number().nullable(),
          problem: z.enum(['no_model', 'away', 'late', 'kept', 'no_vector']).nullable(),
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
})

const ToTry = z.strictObject({
  /** As the settings file writes them, and without `base`. A test may leave out `fields`, `rights` and `open_to_all`: the likeliest ones are looked for then. */
  settings: Settings.refine((settings) => !Object.hasOwn(settings, 'base'), 'must not name "base": the address says which knowledge base it is'),
  secret: ToSave.shape.secret,
  replaces: ToSave.shape.replaces,
})

const hasDocuments = (): HttpError =>
  new HttpError('conflict', 'This knowledge base has documents or sources of its own, and nobody would find them any more. Take them out first, or make another knowledge base for the index.', { reason: 'has_documents' })
const notUsable = ({ code, message }: IndexTest): HttpError =>
  new HttpError('conflict', `Nothing was kept, because the test of this index went wrong. ${message ?? ''}`.trimEnd(), { reason: code !== null && ['no_text', 'fields', 'other_model', 'finds_nothing', 'nothing_to_compare'].includes(code) ? code : 'test_failed', fields: [{ field: 'settings', message: message ?? 'does not work' }] })

/** The base has to be there, and the area has to let pages say where its connections lead. */
async function mayConnect(ctx: Context): Promise<void> {
  await asked(ctx.runtime.bases.get(...at(ctx)))
  if (!hasFeature(ctx.runtime.settings, ctx.area, 'settings')) throw onlyInFile()
}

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
      /** Why no index of the company can be connected. `has_documents`: the base has some of its own. `only_in_file`: the area names its connections in the settings file alone. */
      whyNot: z.enum(['has_documents', 'only_in_file']).nullable(),
      /** That it has here. */
      documents: z.int(),
      stores: z.array(
        z.object({
          store: z.enum(STORE_NAMES),
          title: z.string(),
          /** An address or a machine as its owner finds it. */
          example: z.string(),
          fields: Fields,
          /** The usual one first. */
          signIn: z.array(z.object({ way: z.enum(WAYS), /** The settings name the account as `user`. */ hasUser: z.boolean(), /** What stands behind the name of the way. */ fields: Fields, /** What a person gives as its secret. */ parts: z.array(Part) })),
        }),
      ),
      models: z.object({ /** The one with which this area makes vectors. Null: it has none. */ area: z.string().nullable(), /** The connections to models of the area that can make vectors. */ connections: z.array(z.string()) }),
    }),
    async handle(ctx) {
      const { runtime, area, params: { base } } = ctx
      await asked(runtime.bases.get(...at(ctx)))
      const connection = runtime.indexDesk.nameOf(area, base)
      const now = await shownSettings(runtime, area, connection)
      const documents = await runtime.indexDesk.ownDocuments(area, base)
      return {
        connection, now: now?.kind === 'index' ? now : null, documents,
        whyNot: !hasFeature(runtime.settings, area, 'settings') ? 'only_in_file' as const : documents > 0 ? 'has_documents' as const : null,
        stores: indexForms().map(({ writes: _, signIn, ...form }) => ({ ...form, signIn: signIn.map((one) => ({ ...one, parts: partsOf({ kind: 'index', settings: { store: form.store, sign_in: one.fields.length > 0 ? { [one.way]: {} } : one.way } }) })) })),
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
    summary: 'Looks at an index of the company with settings and a secret that are not saved yet: how many parts it has, which field is which, whether the model of the area made its vectors, and whether three questions find something. It reads ten parts and shows none of them. Nothing is kept, and nothing is written there.',
    params: BasePath,
    body: ToTry,
    errors: ['conflict', 'too_large'],
    answer: Test,
    async handle(ctx) {
      const { runtime, area, caller, params: { base }, body } = ctx
      await mayConnect(ctx)
      const by = personOf(caller).id
      const answer = await runtime.indexDesk.test(area, base, { ...body, settings: body.settings as JsonObject, by })
      if (answer.kind === 'has_documents') throw hasDocuments()
      if (answer.kind === 'wrong_secret') throw wrongSecret(answer.field, answer.message)
      if (answer.kind === 'refused') throw asInTheRequest(settingRefusal(answer))
      const { ok, code } = answer.test
      runtime.log.info('index_tested', { area, base, by, ok, ...(code !== null && { code }) })
      return answer.test
    },
  }),
  route({
    id: 'knowledge_bases.save_index',
    method: 'PUT',
    path: INDEX,
    who: administrators,
    feature,
    summary: 'From now on the knowledge base is searched in this index of the company, by agents and by people. It is tested first, and kept only when a search finds something in it. It is a change of the setting `connections.<name>` with its rules: another place, another field for the rights, or opening it to all needs a second administrator. The way back is to take this setting away.',
    params: BasePath,
    body: ToTry.extend({ secretEndsAt: ToSave.shape.secretEndsAt, reason: ToSave.shape.reason }),
    errors: ['conflict', 'too_large'],
    answer: WasSaved,
    async handle(ctx) {
      const { runtime, area, caller, params: { base }, body: { secretEndsAt = null, ...body } } = ctx
      await mayConnect(ctx)
      const by = personOf(caller).id
      const answer = await runtime.indexDesk.save(area, base, { ...body, settings: body.settings as JsonObject, secretEndsAt, by })
      if (answer.kind === 'has_documents') throw hasDocuments()
      if (answer.kind === 'wrong_secret') throw wrongSecret(answer.field, answer.message)
      if (answer.kind === 'refused') throw asInTheRequest(settingRefusal(answer))
      if (answer.kind === 'not_usable') throw notUsable(answer.test)
      const { number, proposal, secret } = answer.saved
      runtime.log.info('index_saved', { area, base, by, waits: proposal !== null, secret })
      return { state: proposal === null ? 'changed' as const : 'waits' as const, number, proposal, secret }
    },
  }),
]

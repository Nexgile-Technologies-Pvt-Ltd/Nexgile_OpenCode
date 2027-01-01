/**
 * Customers, orders and products of the business map in a knowledge base (USE-11, #2475): which of them its documents are compared with, how far that is, and which one is meant where
 * a name in a document fits several. docs/agents/knowledge-facts.md, "Things of the company map", is the page.
 */
import { type RecordsRefusal, RecordsRefused, type RecordsView } from '@nexgile/agent-runtime/document-records'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { asked as askedBase, at as placeOf, BasePath, type Context, limit, Maker, makersIn, ONE, who } from './knowledge-bases.ts'

const feature = 'across' as const
const RECORDS = `${ONE}/records`
/** A list and its records are read with the rights of a person, and what a person decided about a name stays. */
const people = { ...who, people: true } as const

const CODES: Record<RecordsRefusal, HttpErrorCode> = { person_only: 'forbidden', is_there: 'conflict', too_many_things: 'conflict', no_way: 'conflict', changed: 'conflict', switched_off: 'conflict' }
export async function asked<T>(work: Promise<T>): Promise<T> {
  try {
    return await askedBase(work)
  } catch (error) {
    // `list_no_rights`: why the list cannot be asked with the rights of this person
    if (error instanceof RecordsRefused) throw new HttpError(CODES[error.code], error.message, { reason: error.why === null ? error.code : `list_${error.why}` })
    throw error
  }
}
/** They belong to the knowledge bases, and without them there is nothing at these addresses. */
export function at(ctx: Context): ReturnType<typeof placeOf> {
  if (!hasFeature(ctx.runtime.settings, ctx.area, 'knowledge')) throw new HttpError('not_found', 'Documents that know the business map need the part "knowledge" beside "across" in this area.')
  return placeOf(ctx)
}

const Name = z.string().min(1).max(200)
const Counts = z.object({
  /** In the list of the source, when it was read last. 0 for a thing that has no name or too many records: then its source is asked for each number. */
  records: z.int(),
  /** So many documents of the version that answers name one of them. */
  documents: z.int(),
  /** So many names in them fit several, and nobody has said yet which one is meant. */
  asked: z.int(),
})
const Kind = z.object({
  id: z.uuid(),
  package: z.string(),
  thing: z.string(),
  /** As the map calls them, such as "Customer" and "Accounts of the CRM". Null: the package has the thing no more, or no version of it is in use. */
  title: z.string().nullable(),
  from: z.string().nullable(),
  connection: z.string().nullable(),
  /** The person with whose rights the list is read. */
  by: Maker,
  at: Time,
  lookedAt: Time.nullable(),
  /** Documents are being compared, or wait for it. */
  isComparing: z.boolean(),
  /**
   * Why nobody compares now. Null: all is well. `away`: the source does not answer. `too_much`: a document is too long, or the list. `no_thing`, `no_package`: the map has it no more, and
   * what was found is gone. `no_person`, `no_rights`, `not_connected`, `no_access`, `no_connection`: the person of the list, or the package, may not ask the source any more. `stopped`, `off`.
   */
  problem: z.enum(['off', 'stopped', 'no_person', 'no_thing', 'no_rights', 'no_access', 'no_connection', 'not_connected', 'no_package', 'away', 'too_much']).nullable(),
  problemSince: Time.nullable(),
  /** Null: the caller sees no record of this list in its source, so they do not hear how many there are. */
  counts: Counts.nullable(),
})
const View = z.object({
  may: z.object({ /** Take a thing into the base, or out of it. */ set: z.boolean(), /** Have the list read again now. */ compare: z.boolean(), /** Say which one a name means. */ decide: z.boolean() }),
  kinds: z.array(Kind),
  /** What the packages of the area have beside those. Only for whoever may take one in. */
  choices: z.array(z.object({ package: z.string(), packageTitle: z.string(), thing: z.string(), title: z.string(), from: z.string(), connection: z.string() })),
})
const KindPath = BasePath.extend({ kind: z.uuid() })
const Number = z.string().regex(/^[1-9]\d{0,17}$/, 'is not the number of something in this list')
export const Record = z.object({ /** Null: agents may not show the number. */ key: z.string().nullable(), name: z.string().nullable(), /** Where it is, to tell two of one name apart. */ town: z.string().nullable() })

async function viewOf(ctx: Context, { may, kinds, choices }: RecordsView): Promise<z.input<typeof View>> {
  const makers = kinds.map(({ madeBy }) => ({ kind: 'person' as const, id: madeBy }))
  const makerOf = await makersIn(ctx.runtime, ctx.area, makers)
  return {
    may, choices,
    kinds: kinds.map(({ madeBy: _, madeAt: at, problem, ...one }, i) => ({ ...one, by: makerOf(makers[i]!), at, problem: problem as z.input<typeof Kind>['problem'] })),
  }
}
const now = async (ctx: Context) => viewOf(ctx, await asked(ctx.runtime.recordsInDocuments.view(...at(ctx))))

export const knowledgeRecordRoutes = [
  route({
    id: 'knowledge_records.view',
    method: 'GET',
    path: RECORDS,
    who,
    feature,
    summary: 'The things of the business map that the documents of a knowledge base are compared with, such as the customers of the CRM, and how far that is. For whoever may search in the base or change it.',
    params: BasePath,
    answer: View,
    handle: now,
  }),
  route({
    id: 'knowledge_records.add',
    method: 'POST',
    path: RECORDS,
    who: people,
    feature,
    summary: 'Takes a thing of the map of a package into the base: from now on its documents are compared with the list of the source, which is read with the rights of this person. For the owner of the base and an administrator; only a person can do it.',
    params: BasePath,
    body: z.strictObject({ package: Name, thing: Name }),
    answer: View,
    errors: ['conflict'],
    status: 201,
    async handle(ctx) {
      await asked(ctx.runtime.recordsInDocuments.add(...at(ctx), ctx.body))
      return now(ctx)
    },
  }),
  route({
    id: 'knowledge_records.remove',
    method: 'DELETE',
    path: `${RECORDS}/:kind`,
    who,
    feature,
    summary: 'Takes a thing of the map out of the base. What was found in its documents goes with it, and the documents stay as they are.',
    params: KindPath,
    answer: View,
    async handle(ctx) {
      await asked(ctx.runtime.recordsInDocuments.remove(...at(ctx), ctx.params.kind))
      return now(ctx)
    },
  }),
  route({
    id: 'knowledge_records.compare',
    method: 'POST',
    path: `${RECORDS}/:kind/compare`,
    who: people,
    feature,
    summary: 'Has the list of the source read again now, and not in the next night. When the person whose rights it has may ask the source no more, it has those of the caller from now on, if they may choose the things of the base.',
    params: KindPath,
    answer: View,
    errors: ['conflict'],
    async handle(ctx) {
      await asked(ctx.runtime.recordsInDocuments.compare(...at(ctx), ctx.params.kind))
      return now(ctx)
    },
  }),
  route({
    id: 'knowledge_records.names',
    method: 'GET',
    path: `${RECORDS}/names`,
    who: people,
    feature,
    summary: 'Names in documents that fit several records, for a person who may read the document and sees each of these records in its source. Somebody else hears nothing of them, and a program cannot ask.',
    params: BasePath,
    query: z.object({ /** `decided`: those of which a person has said which one it is. */ state: z.enum(['open', 'decided']).default('open'), /** `next` of the page before. */ after: Number.optional(), limit: limit(20, 50) }),
    answer: z.object({
      names: z.array(z.object({
        id: z.string(), kind: z.uuid(),
        /** What it is, such as "Customer". */
        title: z.string(),
        document: z.object({ name: z.string(), title: z.string() }),
        /** The part of its text, from 1, and how people call the place. */
        part: z.int(),
        place: z.string(),
        /** The words of the document. They come from outside. */
        said: z.string(),
        /** The likeliest first. Of a decided one the record that somebody has chosen, or nothing when it is none of them. */
        mayBe: z.array(Record),
        /** Who has said it. Null: nobody yet. */
        decided: z.object({ by: Maker, at: Time }).nullable(),
      })),
      /** Null: this was all. A page can be shorter than its `limit`, or empty, and have a next one. */
      next: z.string().nullable(),
      /** Titles of sources that did not say who may read their documents, so nothing of theirs is here. */
      notAsked: z.array(z.string()),
    }),
    async handle(ctx) {
      const { limit, state, after } = ctx.query
      const found = await asked(ctx.runtime.recordsInDocuments.openNames(...at(ctx), { limit, decided: state === 'decided', ...(after !== undefined && { after }) }))
      const makers = found.names.flatMap(({ decided }) => (decided === null ? [] : [{ kind: 'person' as const, id: decided.by }]))
      const makerOf = await makersIn(ctx.runtime, ctx.area, makers)
      return { ...found, names: found.names.map(({ decided, ...name }) => ({ ...name, decided: decided && { by: makerOf(makers.find(({ id }) => id === decided.by)!), at: decided.at } })) }
    },
  }),
  route({
    id: 'knowledge_records.decide',
    method: 'POST',
    path: `${RECORDS}/names/:name`,
    who: people,
    feature,
    summary: 'Says which of the records is meant by a name in a document, that it is none of them, or takes back what somebody has said. It holds for the next text of this document, too, as long as the record is there. Only a person can do it.',
    params: BasePath.extend({ /** The `id` of the name. */ name: Number }),
    body: z.union([z.strictObject({ is: z.literal('one'), /** Its place in `mayBe`, from 0, and the number that stood there. */ at: z.int().min(0).max(20), key: z.string().max(500).nullable() }), z.strictObject({ is: z.literal('none') }), /** Takes back what somebody has said of it: the documents are compared once more, and it is asked again. */ z.strictObject({ is: z.literal('open') })], { error: 'says neither which one it is ({"is": "one", "at": 0, "key": "4711"}), nor that it is none of them ({"is": "none"})' }),
    answer: null,
    errors: ['conflict'],
    async handle(ctx) {
      const { body } = ctx
      if (body.is === 'open') return asked(ctx.runtime.recordsInDocuments.askAgain(...at(ctx), ctx.params.name))
      await asked(ctx.runtime.recordsInDocuments.decide(...at(ctx), ctx.params.name, body.is === 'none' ? 'none' : { at: body.at, key: body.key }))
    },
  }),
]

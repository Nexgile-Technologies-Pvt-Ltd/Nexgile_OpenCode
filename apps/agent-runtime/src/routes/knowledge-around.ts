/**
 * From a thing in the facts of a knowledge base to its records in the systems (USE-7, #2471): what the CRM and the ERP have of this customer now, for whoever looks.
 * docs/agents/knowledge-facts.md, "From a thing to its records", is the page.
 */
import { MOST_ROWS_OF_LIST, type NamedThing, type RowsOfSource } from '@nexgile/agent-runtime/document-records'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { route } from '../http/routes.ts'
import { BasePath, type Context, who } from './knowledge-bases.ts'
import { asked as askedFacts, FACTS_PATH, Number } from './knowledge-facts.ts'
import { asked, at as placeOf, Record } from './knowledge-records.ts'

const feature = 'knowledge_facts' as const
const AROUND = `${FACTS_PATH}/things/:thing/records`
/** Each source is asked with the rights of a person, so a program hears nothing. */
const people = { ...who, people: true } as const

const State = z.enum(['there', 'none', 'away', 'stopped', 'not_connected'])
const Rows = z.object({
  /** As the map calls them, such as "Accounts of the CRM". */
  title: z.string(),
  connection: z.string(),
  /** `none`: no row that this person may see. `away`: the source does not answer. `stopped`: somebody has stopped it. `not_connected`: this person has not connected their own account of it. */
  state: State,
  /** The fields that agents may show. `reads`: a number with a point, a moment in any time zone, or true and false. */
  columns: z.array(z.object({ name: z.string(), title: z.string(), reads: z.enum(['text', 'amount', 'moment', 'flag']), currency: z.string().nullable(), /** The field of the same row that has it. */ currencyField: z.string().nullable() })),
  /** A value for each of the columns. */
  rows: z.array(z.array(z.string().nullable())),
  hasMore: z.boolean(),
})
const rowsOf = ({ rows, ...rest }: RowsOfSource): z.input<typeof Rows> => ({ ...rest, rows: rows.map((row) => [...row]) })

/** Without the map of the company there is nothing at these addresses. */
function at(ctx: Context): ReturnType<typeof placeOf> {
  if (!hasFeature(ctx.runtime.settings, ctx.area, 'across')) throw new HttpError('not_found', 'The records of a thing need the part "across" beside "knowledge_facts" in this area.')
  return placeOf(ctx)
}
/** The names come from the facts and not from the caller, so nobody searches the systems with words of their own here. */
async function named(ctx: Context, thing: string): Promise<NamedThing> {
  const { thing: { name, also }, kindTitle } = await askedFacts(ctx.runtime.facts.around(...at(ctx), thing, { each: 1 }))
  return { names: [name, ...also], kind: kindTitle }
}

export const knowledgeAroundRoutes = [
  route({
    id: 'knowledge_facts.records',
    method: 'POST',
    path: AROUND,
    who: people,
    feature,
    summary: 'The records of a thing in the systems of the company, such as the customer in the CRM and in the ERP. Each system is asked now, with the rights of the caller, and nothing of it is kept. What is not for them is left out. Who has looked stands in the record of the area.',
    params: BasePath.extend({ thing: Number }),
    answer: z.object({
      found: z.array(z.object({
        /** The thing of the map in this base. */
        kind: z.uuid(),
        /** "Customer" */
        title: z.string(),
        /** The connection whose list knows the name. */
        connection: z.string(),
        /** Several: the name fits them all, and nobody can say which one the documents mean. Then `sources` and `lists` are empty. */
        records: z.array(Record),
        hasMore: z.boolean(),
        /** The one record in each system that has a part of the thing. */
        sources: z.array(Rows),
        /** And lists whose rows name it, which nobody has asked yet. */
        lists: z.array(z.object({ link: z.string(), title: z.string(), /** What the map calls the link, such as "is paid by". */ how: z.string(), connection: z.string() })),
      })),
      /** Lists that this person may ask, and that could not be asked now. */
      closed: z.array(z.object({ title: z.string(), connection: z.string(), state: State })),
    }),
    errors: ['conflict'],
    async handle(ctx) {
      const { found, closed } = await asked(ctx.runtime.recordsInDocuments.around(...at(ctx), await named(ctx, ctx.params.thing)))
      return { closed, found: found.map(({ kind, title, connection, records, hasMore, sources, lists }) => ({ kind, title, connection, records, hasMore, lists, sources: sources.map(rowsOf) })) }
    },
  }),
  route({
    id: 'knowledge_facts.records_list',
    method: 'POST',
    path: `${AROUND}/:kind/:link`,
    who: people,
    feature,
    summary: `The first ${MOST_ROWS_OF_LIST} rows of a list whose rows name the record of this thing, such as the invoices of a customer. Asked now, with the rights of the caller.`,
    params: BasePath.extend({ thing: Number, kind: z.uuid(), link: z.string().min(1).max(200) }),
    answer: Rows,
    errors: ['conflict'],
    async handle(ctx) {
      const { thing, kind, link } = ctx.params
      const list = await asked(ctx.runtime.recordsInDocuments.listAround(...at(ctx), await named(ctx, thing), { kind, link }))
      if (list === null) throw new HttpError('not_found', 'This record has no such list for you now.')
      return rowsOf(list)
    },
  }),
]

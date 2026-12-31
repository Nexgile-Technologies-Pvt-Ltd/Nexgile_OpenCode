/**
 * The documents that may be used for decisions (docs/agents/knowledge.md). The owner of a page looks for it, reads it as an agent gets it, and
 * approves this version for some days and some cases. Documents are read with the account of the person who asks.
 */
import { DeskRefused, type DeskRefusal, draftOf } from '@nexgile/agent-runtime/knowledge'
import { z } from 'zod'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { Day, Id, RoleName, Search, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const CODES: Record<DeskRefusal, HttpErrorCode> = {
  no_connection: 'not_found', not_there: 'not_found', not_owner: 'forbidden', no_answer: 'unavailable', stopped: 'conflict', needs_access: 'conflict', not_usable: 'conflict', changed: 'conflict', of_others: 'conflict',
}
/** What the desk refuses, as an answer of this program. `reason` says to the Console what the person can do. */
async function asked<T>(work: Promise<T>): Promise<T> {
  try {
    return await work
  } catch (error) {
    if (error instanceof DeskRefused) throw new HttpError(CODES[error.code], error.message, { reason: error.code })
    throw error
  }
}

const Connection = z.string().min(1).max(200)
const Page = z.string().min(1).max(1000).regex(/^\P{Cc}*$/u, 'has signs in it that nobody can see')
/** The name of a field of the input, and the values for which the page holds. */
const HoldsFor = z.record(z.string(), z.array(z.string()))
const word = z.string().trim().min(1).max(200).regex(/^\P{Cc}*$/u, 'has signs in it that nobody can see')
const NewHoldsFor = z
  .record(z.string().max(100).regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'is not the name of a field: letters, digits and "_"'), z.array(word).min(1, 'names no value').max(100))
  .refine((all) => Object.keys(all).length <= 10, 'has more than 10 fields')
  .transform((all) => Object.fromEntries(Object.entries(all).map(([field, values]) => [field, [...new Set(values)]])))

const Found = z.object({
  page: z.string(),
  title: z.string(),
  address: z.string(),
  version: z.string(),
  changedAt: z.string().nullable(),
  /** Only its writers see this version, so it cannot be approved. */
  isDraft: z.boolean(),
  /** What is approved of it now. Another version than `version`: nobody decides with it. */
  approved: z.object({ version: z.string(), owner: z.string(), until: z.string() }).nullable(),
})
const Approved = z.object({
  connection: z.string(),
  page: z.string(),
  title: z.string(),
  address: z.string(),
  version: z.string(),
  owner: z.string(),
  from: z.string(),
  until: z.string(),
  holdsFor: HoldsFor,
  note: z.string().nullable(),
  approvedBy: ChangedBy,
  approvedAt: Time,
  /** `used`: agents decide with it. `ends`: they still do, and its last day is near. `newer`: somebody has seen another version. `over`: its last day has passed. `later`: its first day is still to come. */
  state: z.enum(['used', 'ends', 'newer', 'over', 'later']),
  newerVersion: z.string().nullable(),
  newerAt: Time.nullable(),
  mayApprove: z.boolean(),
  mayWithdraw: z.boolean(),
})
const Said = z.object({ title: z.string(), address: z.string().nullable(), owner: z.string(), /** Null: hidden. */ quote: z.string().nullable() })

/** What an owner has said about two sources that disagree. */
const SourceAnswer = z.object({
  package: z.string(),
  agent: z.string(),
  field: z.string(),
  /** `other_person`: the documents were read with the access of somebody else, so their words and the draft are not here. */
  values: z.enum(['shown', 'other_person']),
  said: z.tuple([Said, Said]),
  /** Which of the two is right: 0 or 1. Null: none of them. */
  right: z.int().nullable(),
  note: z.string().nullable(),
  by: ChangedBy,
  at: Time,
  run: Id,
  /** A file for the package. It is a draft: somebody approves it there. */
  draft: z.object({ path: z.string(), text: z.string() }).nullable(),
})

const params = z.object({ area: z.string() })
const which = z.object({ connection: Connection, page: Page })
const who = { kind: 'any_role', people: true } as const

export const pageRoutes = [
  route({
    id: 'pages.list',
    method: 'GET',
    path: '/api/v1/areas/:area/pages',
    who,
    summary: 'The documents that are approved for decisions: all of them for a builder, an operator, an auditor and an administrator, and for others those that they own.',
    params,
    answer: z.object({
      pages: z.array(Approved),
      /** The connections to documents. Empty for a person who may not approve a page. */
      connections: z.array(z.string()),
      /** The roles of the person that may own pages. */
      owners: z.array(z.string()),
    }),
    async handle({ runtime, area, caller }) {
      const { pages, connections, owners } = await runtime.pages.list(area, personOf(caller).id)
      const names = await namesIn(runtime, area, pages.map(({ approvedBy }) => approvedBy))
      return { connections, owners, pages: pages.map((page) => ({ ...page, approvedBy: { id: page.approvedBy, name: names.get(page.approvedBy) ?? null } })) }
    },
  }),
  route({
    id: 'pages.find',
    asks: true,
    method: 'POST',
    path: '/api/v1/areas/:area/pages/find',
    who,
    summary: 'The documents that the person finds with these words, with their own account. Only for somebody who may own pages.',
    params,
    body: z.strictObject({ connection: Connection, question: Search }),
    errors: ['conflict'],
    answer: z.object({ documents: z.array(Found) }),
    handle: async ({ runtime, area, caller, body: { connection, question }, request }) => ({ documents: await asked(runtime.pages.find(area, personOf(caller).id, connection, question, request.signal)) }),
  }),
  route({
    id: 'pages.read',
    method: 'GET',
    path: '/api/v1/areas/:area/pages/text',
    who,
    summary: 'One document as an agent gets it, read with the account of the person. Only for somebody who may own pages.',
    params,
    query: which,
    errors: ['conflict'],
    answer: Found.extend({ connection: z.string(), /** What it quotes from elsewhere begins its lines with "> ". The text comes from outside. */ parts: z.array(z.object({ place: z.string(), text: z.string() })) }),
    handle: ({ runtime, area, caller, query, request }) => asked(runtime.pages.read(area, personOf(caller).id, query, request.signal)),
  }),
  route({
    id: 'pages.approve',
    method: 'PUT',
    path: '/api/v1/areas/:area/pages',
    who,
    summary: 'Agents may decide with this version of the document from now on, on these days and for these cases. It takes the place of the version that was approved before. The record of the area names the person.',
    params,
    body: z
      .strictObject({
        connection: Connection,
        page: Page,
        /** The version that the person has read. When the document has another one by now, nothing is approved. */
        version: z.string().min(1).max(200),
        owner: RoleName,
        from: Day,
        until: Day,
        holdsFor: NewHoldsFor,
        note: z.string().trim().max(2000).nullable(),
      })
      // a day that is none has its own message
      .refine(({ from, until }) => from <= until || !Day.safeParse(from).success || !Day.safeParse(until).success, { path: ['until'], message: 'is before the first day' }),
    errors: ['conflict'],
    answer: null,
    async handle({ runtime, area, caller, body, request }) {
      const { id } = personOf(caller)
      await asked(runtime.pages.approve(area, id, { ...body, note: body.note || null }, request.signal))
      runtime.log.info('page_approved', { area, connection: body.connection, page: body.page, owner: body.owner, by: id })
    },
  }),
  route({
    id: 'pages.withdraw',
    method: 'DELETE',
    path: '/api/v1/areas/:area/pages',
    who,
    summary: 'Nobody decides with this document any more. For its owner and for an administrator. The record of the area names the person.',
    params,
    query: which,
    answer: null,
    async handle({ runtime, area, caller, query }) {
      const { id } = personOf(caller)
      await asked(runtime.pages.withdraw(area, id, query))
      runtime.log.info('page_withdrawn', { area, ...query, by: id })
    },
  }),
  route({
    id: 'pages.answers',
    method: 'GET',
    path: '/api/v1/areas/:area/pages/answers',
    who,
    summary: 'What owners have said when two approved sources disagreed, the newest first, each with a draft of a rule for the business map. For the owners of one of the two sources and for auditors. Whoever else sees every page gets it without the words of the documents.',
    params,
    answer: z.object({ answers: z.array(SourceAnswer) }),
    async handle({ runtime, area, caller }) {
      const rows = await runtime.pages.answers(area, personOf(caller).id)
      const names = await namesIn(runtime, area, rows.map(({ person }) => person))
      return {
        answers: rows.map((row): z.input<typeof SourceAnswer> => {
          const { package: name, agent, field, said: [first, second], between, right, note, person, at, runId, showsPassages } = row
          const saidOf = ({ title, address, owner, quote }: typeof first) => ({ title, address, owner, quote: showsPassages ? quote : null })
          const side = between.findIndex(({ key }) => key === right)
          return { package: name, agent, field, values: showsPassages ? 'shown' : 'other_person', said: [saidOf(first), saidOf(second)], right: side < 0 ? null : side, note, by: { id: person, name: names.get(person) ?? null }, at, run: runId, draft: showsPassages ? draftOf(row) : null }
        }),
      }
    },
  }),
]

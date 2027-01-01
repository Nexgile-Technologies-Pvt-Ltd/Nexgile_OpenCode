/**
 * USE-1 (#2465): what the company map has for the words of one person.
 *
 * While they type a question in a chat, `offered` has the numbers and things that fit, as the `@` menu shows them: only what they may ask about, and never a draft.
 *
 * `list` and `forget` are about what words with several meanings mean for them (docs/cloud/data-questions.md, "With the company map"). A chat asks back once and keeps the answer; here its person sees
 * what was kept, and takes it away, so that they are asked again. Nobody else sees it.
 *
 * All need the switch `cloud.company_map`. Under /api/v1/orgs/:orgId/company-map/words:
 *
 * GET    /         companyMapWords.list     company_map.read
 * DELETE /         companyMapWords.forget   company_map.read
 * GET    /offered  companyMapWords.offered  company_map.read: nothing for whoever may not ask the sources
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'
import { COMPANY_MAP_KINDS } from './company-map.ts'

export const COMPANY_MAP_WORD_LIMITS = { /** The newest ones of a person. */ kept: 500, /** In the menu, the best first. */ offered: 8, typedChars: 200 } as const

export const CompanyMapWordChoice = z.strictObject({
  id: Id,
  /** As they wrote it. */
  word: z.string().max(300),
  /** Null: the map has no such entry for them any more, and they will be asked again. `field`: it is this column of the table. */
  means: z.strictObject({ kind: z.enum(COMPANY_MAP_KINDS), id: z.string().max(300), field: z.string().max(300).nullable(), title: z.string().max(300), about: z.string().max(300).nullable() }).nullable(),
  chosenAt: Timestamp,
})
export type CompanyMapWordChoice = z.infer<typeof CompanyMapWordChoice>

/** A number, a thing, or a table that is a part of none. */
export const CompanyMapOffer = z.strictObject({
  kind: z.enum(['number', 'thing', 'object']),
  id: z.string().max(300),
  title: z.string().max(300),
  /** What goes into the question: the title, with its name in a query where two have the same title. */
  says: z.string().max(700),
  about: z.string().max(300).nullable(),
})
export type CompanyMapOffer = z.infer<typeof CompanyMapOffer>

const PATH = '/api/v1/orgs/:orgId/company-map/words'
/** A person and what they mean: never a token. */
const people = { auth: 'session', scope: 'org' } as const

export const COMPANY_MAP_WORD_ROUTES = {
  'companyMapWords.list': defineRoute({ ...people, id: 'companyMapWords.list', method: 'GET', path: PATH, params: z.strictObject({ orgId: Id }), response: z.strictObject({ items: z.array(CompanyMapWordChoice).max(COMPANY_MAP_WORD_LIMITS.kept) }) }),
  'companyMapWords.offered': defineRoute({
    ...people, id: 'companyMapWords.offered', method: 'GET', path: `${PATH}/offered`, params: z.strictObject({ orgId: Id }), query: z.strictObject({ words: z.string().max(COMPANY_MAP_WORD_LIMITS.typedChars) }),
    response: z.strictObject({ items: z.array(CompanyMapOffer).max(COMPANY_MAP_WORD_LIMITS.offered) }),
  }),
  /** Without `id`: all of them. */
  'companyMapWords.forget': defineRoute({ ...people, id: 'companyMapWords.forget', method: 'DELETE', path: PATH, params: z.strictObject({ orgId: Id }), query: z.strictObject({ id: Id.optional() }), response: z.strictObject({ forgotten: z.number().int().min(0) }) }),
} as const

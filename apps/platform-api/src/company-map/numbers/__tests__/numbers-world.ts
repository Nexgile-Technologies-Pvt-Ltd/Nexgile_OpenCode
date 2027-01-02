/** Two real databases, a company map over both, and tokens that ask its numbers (USE-9): `acrossWorld` with the routes of the tokens and of their numbers. */
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { apiTokenHandlers } from '../../../modules/api-tokens/handlers.ts'
import { companyMapVersionHandlers } from '../../versions/routes.ts'
import { acrossWorld, CUSTOMERS, euros, INVOICES, regionOf } from '../../across/__tests__/across-world.ts'
import { companyMapNumberHandlers } from '../routes.ts'

export type Answer = { status: number; body: any; text: string }

/** What a program that reads the lists counts by hand, in cents, for each group. An invoice of month `m` is sent on the 15th. */
export const monthOf = ({ no }: { no: number }): number => 1 + (no % 12)
export function byHand(group: (invoice: (typeof INVOICES)[number]) => string, which: (invoice: (typeof INVOICES)[number]) => boolean = () => true): Record<string, string> {
  const sums = new Map<string, number>()
  for (const invoice of INVOICES.filter(which)) sums.set(group(invoice), (sums.get(group(invoice)) ?? 0) + invoice.cents)
  return Object.fromEntries([...sums].map(([name, cents]) => [name, euros(cents)]).sort())
}
export const regionOfInvoice = ({ customer }: { customer: number }): string => regionOf(customer)
export { CUSTOMERS, INVOICES }

export async function numbersWorld({ withinMs }: { withinMs?: number } = {}) {
  const m = await acrossWorld(undefined, (deps, env) => ({ ...apiTokenHandlers(deps), ...companyMapVersionHandlers(deps), ...companyMapNumberHandlers(deps, env, withinMs) }))
  const { x } = m
  const map = `/api/v1/orgs/${x.A}/company-map`
  let count = 0
  const world = {
    ...m, mapPath: map,
    /** A new token of a person, or of the organisation with a role. */
    async token(who: Person, { name = `program ${++count}`, numbers, scopes = ['company_map:ask'], role, orgId = x.A, status = 201 }: { name?: string; numbers?: unknown; scopes?: string[]; role?: 'admin' | 'editor' | 'viewer'; orgId?: string; status?: number } = {}) {
      const answer: Answer = await x.api.call(who, 'POST', role ? `/api/v1/orgs/${orgId}/api-tokens` : `/api/v1/orgs/${orgId}/me/api-tokens`, { name, scopes, ...(role && { role }), ...(numbers !== undefined && { numbers }) })
      if (answer.status !== status) throw new Error(`a token answered ${answer.status} ${answer.text.slice(0, 1_000)}`)
      return { name, id: answer.body?.apiToken?.id as string, secret: answer.body?.token as string, answer, call: world.with(answer.body?.token) }
    },
    with: (secret: string) => (method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> => x.api.call(null, method, path, body, { authorization: `Bearer ${secret}`, ...headers }),
    value: (id: string, query = ''): string => `${map}/numbers/${id}/value${query && `?${query}`}`,
  }
  return world
}
export type NumbersWorld = Awaited<ReturnType<typeof numbersWorld>>
/** The lines as `{ 'North': '1.5' }`. */
export const linesOf = ({ body }: Answer): Record<string, string | null> => Object.fromEntries((body.lines as Array<{ of: string[]; value: string | null }>).map(({ of, value }) => [of.join(' | '), value]))

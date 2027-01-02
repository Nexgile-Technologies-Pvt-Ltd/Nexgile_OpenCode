/**
 * Lists of Specs with many rows in them (#2512): what the requests of the isolation suite have made, and each of these rows many times. Studio has the same for its lists
 * (`studio/programs/__tests__/filled-lists.ts`).
 */
import { ROUTES, type AnyRouteDef } from '@nexgile/platform-client'
import { repeatRows } from '../../../../../packages/agent-runtime/src/testing/many-rows.ts'
import { requestFor } from '../../../test/helpers/isolation.ts'
import { orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { ISOLATION_FIXTURES, type FixtureRequest, type IsolationFixture } from '../../../test/isolation-fixtures.ts'
import { fieldsOf, type Json, WAYS } from '../../studio/programs/__tests__/filled-lists.ts'

export { fieldsOf, type Json }
export const routeOf = (id: string) => (ROUTES as Record<string, AnyRouteDef>)[id]!

export interface FilledSpecs {
  w: OrgsWorld
  c: TwoOrgContext
  /** What the request of the isolation suite asks each list for. */
  at: ReadonlyMap<string, FixtureRequest>
  ask(id: string, more: Record<string, string>, who?: Person): Promise<Answer>
  /** All pages of a list, `limit` at a time where it takes one. `rows`: where the rows stand in an answer. */
  pagesOf(id: string, more?: Record<string, string>, limit?: number, who?: Person, rows?: string): Promise<Json[]>
}

/** `many`: of which tables each row is repeated how often. `more`: statements that make or change rows at the end. */
export async function fillSpecs(name: string, lists: readonly string[], { many, more, before, onQuery }: { /** Hears each statement of the service. */ onQuery?: (name: string) => void; many: (table: string) => number; /** What is made first, by other requests than those of the lists. */ before?: (c: TwoOrgContext, at: Map<string, FixtureRequest>) => Promise<void>; more: (filled: Pick<FilledSpecs, 'c' | 'at'>) => readonly string[] }): Promise<FilledSpecs> {
  const w = await orgsWorld({ config: { rateLimitFactor: 100_000 }, ...(onQuery && { observer: { onQuery } }) })
  const c = await twoOrgs(w, name)
  const { admin } = w.t
  const at = new Map<string, FixtureRequest>()
  for (const id of lists) at.set(id, (await (ISOLATION_FIXTURES as Record<string, IsolationFixture>)[id]!.setup!(c)).input)
  await before?.(c, at)
  await repeatRows(admin, many)
  const changed = (sql: string) => admin.begin(async (tx) => {
    await tx.unsafe('set local session_replication_role = replica')
    await tx.unsafe(sql)
  })
  for (const sql of more({ c, at })) await changed(sql).catch((error: unknown) => { throw new Error(`${String(error)}\n${sql.slice(0, 600)}`) })
  await admin.unsafe('analyze')

  const filled: FilledSpecs = {
    w, c, at,
    ask(id, asked, who = c.members.A.owner) {
      const input = at.get(id)!
      const { method, path, body } = requestFor(routeOf(id), { ...input, query: asked })
      w.clock.now += 1_000
      return w.call(who, method, path, body)
    },
    async pagesOf(id, asked = {}, limit, who, rows = 'items') {
      const fields = fieldsOf(routeOf(id).query)
      const way = 'offset' in fields ? 'offset' : WAYS.find((one) => one in fields)
      const pages: Json[] = []
      for (let next: string | null = null; ;) {
        const answer = await filled.ask(id, { ...asked, ...(limit !== undefined && 'limit' in fields && { limit: String(limit) }), ...(next !== null && { [way!]: next }) }, who)
        if (answer.status !== 200) {
          // what the service logged says what was wrong with the rows
          const logged = answer.status === 500 ? w.logs().findLast(({ level }) => level === 'error') : undefined
          if (logged) console.error(id, logged)
          throw new Error(`${id}, page ${pages.length + 1}: ${answer.status} ${answer.text.slice(0, 300)}`)
        }
        pages.push(answer.body)
        next = way === undefined ? null : ((answer.body.nextCursor ?? answer.body.next ?? answer.body.nextOffset ?? null) as string | null)
        // or only that there are more, which begin after the last of its rows
        if (next === null && way === 'before' && answer.body.more === true) next = ((answer.body[rows] as Json[] | undefined)?.at(-1)?.id ?? null) as string | null
        // a list that is asked from a row on says how many rows there are, and not where the next page begins
        const read = pages.reduce((sum, page) => sum + ((page[rows] as Json[] | undefined)?.length ?? 0), 0)
        if (next === null && way === 'offset' && typeof answer.body.total === 'number' && read < answer.body.total) next = String(read)
        if (next === null) return pages
        if (pages.length > 2_000) throw new Error(`${id} does not end.`)
      }
    },
  }
  return filled
}

/** What somebody can make of a cursor, and of what stands in one. */
export const madeOf = (cursor: string): string[] => {
  const text = Buffer.from(cursor, 'base64url').toString('utf8')
  const isText = Buffer.from(text, 'utf8').toString('base64url') === cursor
  const other = [
    (was: string) => `${was}\u0000`, (was: string) => was.slice(0, -2), (was: string) => was.replace(/\d/g, '9'), (was: string) => was.replace(/\d/g, '0'), (was: string) => was.replace(/\d+/, '99999999999999999999'), (was: string) => was.replace(/\d+/, '-1'),
    (was: string) => was.replace(/\d{4}-\d\d-\d\dT/, '2027-02-30T'), (was: string) => was.replace(/T\d\d:/, 'T24:'), (was: string) => was.replace(/[0-9a-f]{8}-/g, "' or 1=1 --"), (was: string) => was.replace(/\d{4}-\d\d-\d\dT/, '0000-00-00T'), (was: string) => was.replace(/\d{4}-\d\d-\d\dT/, '+275760-09-13T'), (was: string) => was.replace(/[.,_|~]/g, ''), (was: string) => `${was}${was}`,
    (was: string) => was.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/, '-'.repeat(36)), (was: string) => was.replace(/"[^"]*"/, '"\\u0000"'), (was: string) => was.replace(/"[^"]*"/g, 'null'), (was: string) => was.replace(/.$/, '\u0000$&'), (was: string) => was.replace(/\d+/, '5000000000'), (was: string) => was.replace(/\d+/, '1.5'),
    (was: string) => was.replace(/"([^"]*)"/g, '"$1\\u0000"'), (was: string) => was.replace(/\d{4}-\d\d-\d\dT[^"|_ ]*/, '1'), (was: string) => was.replace(/\d{13}/, '9999999999999999'), (was: string) => was.replace(/\d{13}/, '999999999999999'),
  ]
  return [...new Set([...other.map((of) => of(cursor)), ...(isText ? other.map((of) => Buffer.from(of(text), 'utf8').toString('base64url')) : []), 'x', '!', '0', '-1', '[]', Buffer.from('[]').toString('base64url'), Buffer.from('null').toString('base64url'), Buffer.from('{}').toString('base64url'), '\u0000', 'x'.repeat(3_000)])].filter((one) => one !== cursor && one !== '')
}

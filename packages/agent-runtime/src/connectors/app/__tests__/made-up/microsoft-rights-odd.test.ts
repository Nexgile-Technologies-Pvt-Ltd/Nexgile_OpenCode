/** What the actions on rights say when two have the same name, SharePoint gives half an answer or the site lies elsewhere (ACT-3, #2137). */
import { beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { ADAM, microsoftWorld } from './microsoft-world.ts'

const w = microsoftWorld()
const FINANCE = 'https://fabrikam.sharepoint.com/sites/finance'
let at: JsonObject
beforeEach(async () => {
  await w.tell('site', { site: 'Finance', owners: ['mia', 'olivia'], members: ['eddie'], visitors: ['victor'] })
  const { library } = (await w.out('find-libraries', { site: FINANCE })).find(({ name }: any) => name === 'Contracts')
  await w.tell('file', { in: 'Finance/Contracts', path: 'Loan.txt', text: 'Loan', by: 'eddie' })
  at = { library, file: 'Loan.txt' }
})
/** One answer comes otherwise. */
const instead = (of: RegExp, change: (body: any) => unknown, status?: number) => w.onTheWay(async ([, { pathname }], send) => {
  const answer = await send()
  return of.test(pathname) ? Response.json(change(await answer.json().catch(() => ({}))), { status: status ?? answer.status }) : answer
})
const asBefore = () => w.onTheWay((_, send) => send())
const people = async () => (await w.out('read-who-may-open', at)).people

test('two have the same name here: it asks for the address or the number, and the number is enough', async () => {
  await w.agreed('end-inherited-rights', at)
  await w.agreed('give-right', { ...at, who: ADAM, may: 'read' })
  // in the eyes of the area, somebody else has the name of a group
  const twice = (body: any) => ({ ...body, value: body.value.map((one: any) => (one.Member.Title === 'Adam Admin' ? { ...one, Member: { ...one.Member, Title: 'Finance Visitors' } } : one)) })
  instead(/\/roleassignments$/i, twice)
  for (const action of ['give-right', 'take-right-away']) await w.refused(action, { ...at, who: 'finance visitors', ...(action === 'give-right' && { may: 'change' }) }, /Several have the name "finance visitors" here.*"read-who-may-open"/)
  const { principal } = (await people()).find((one: any) => one.mail === ADAM)
  await w.agreed('take-right-away', { ...at, who: String(principal) })
  asBefore()
  expect((await people()).map((one: any) => one.mail)).not.toContain(ADAM)
})

test('the site has no level of rights for this any more', async () => {
  await w.agreed('end-inherited-rights', at)
  instead(/\/roledefinitions$/i, (body) => ({ ...body, value: body.value.filter((one: any) => one.RoleTypeKind !== 2) }))
  await w.refused('give-right', { ...at, who: ADAM, may: 'read' }, /no level of rights for "read"/)
})

test('before the yes and after it, half an answer is no right', async () => {
  await w.agreed('end-inherited-rights', at)
  const before = await people()
  const odd: Array<[RegExp, (body: any) => unknown]> = [
    [/\/items\(\d+\)$/i, () => ({})],
    [/clientPeoplePickerResolveUser$/i, () => ({})],
    [/\/roleassignments$/i, () => ({})],
    [/\/root:\/Loan\.txt|\/items\/[^/]+$/i, ({ sharepointIds: _, ...body }) => body],
    [/\/root:\/Loan\.txt|\/items\/[^/]+$/i, (body) => ({ ...body, ...(body.sharepointIds && { sharepointIds: { ...body.sharepointIds, siteUrl: undefined } }) })],
  ]
  for (const [of, change] of odd) {
    instead(of, change)
    await w.refused('give-right', { ...at, who: ADAM, may: 'read' }, /./, 'bad_answer')
  }
  // the site gets to know them with the change, and does not say who they are
  const sent: string[] = []
  w.onTheWay(async ([, { pathname }], send) => {
    sent.push(pathname)
    return /\/ensureuser$/i.test(pathname) ? Response.json({}) : send()
  })
  expect((await w.ask('give-right', { ...at, who: ADAM, may: 'read' }, { agreed: {} } as never)).kind).not.toBe('done')
  expect(sent.filter((one) => /roleassignment\(/i.test(one))).toEqual([])
  asBefore()
  expect(await people()).toEqual(before)
})

test('what lies at another address than the settings name is left alone', async () => {
  const elsewhere = (body: any) => JSON.parse(JSON.stringify(body).replaceAll('fabrikam.sharepoint.com', 'other.sharepoint.com'))
  instead(/\/v1\.0\//, elsewhere)
  for (const where of [at, { site: FINANCE }]) await w.refused('read-who-may-open', where, /lies at other\.sharepoint\.com, and the settings of the connection name fabrikam\.sharepoint\.com/)
})

describe('SharePoint says 500', () => {
  const step = /\/addroleassignment/i
  const thrown = (code: string, message?: string) => ({ 'odata.error': { code, ...(message !== undefined && { message: { lang: 'en-US', value: message } }) } })
  beforeEach(() => w.agreed('end-inherited-rights', at))
  const give = () => w.ask('give-right', { ...at, who: ADAM, may: 'read' }, { agreed: {} } as never)

  test('and names what it has thrown: that is a clear no, in its words', async () => {
    w.onTheWay(async ([, { pathname }], send) => (step.test(pathname) ? Response.json(thrown('-2130575342, Microsoft.SharePoint.SPException', ' The list is\n locked. '), { status: 500 }) : send()))
    expect(await give()).toMatchObject({ kind: 'refused', code: 'server_refused', message: expect.stringContaining('The list is locked.') })
    w.onTheWay(async ([, { pathname }], send) => (step.test(pathname) ? Response.json(thrown('-1, System.InvalidOperationException'), { status: 500 }) : send()))
    expect(await give()).toMatchObject({ kind: 'refused', code: 'server_refused', message: expect.stringContaining('does not say why') })
  })
  test('and nothing else, or that its time was over: nobody knows, and the next try finds what was done', async () => {
    for (const answer of [{}, null, thrown('-2147467259, System.TimeoutException', 'Too slow.'), thrown('-1, Microsoft.SharePoint.SPQueryTimeoutException')]) {
      let times = 0
      w.onTheWay(async ([, { pathname }], send) => {
        const real = await send()
        return step.test(pathname) && times++ === 0 ? Response.json(answer, { status: 500 }) : real
      })
      const first = await give()
      expect(first).toMatchObject({ kind: 'not_known' })
      asBefore()
      const again = await w.done('give-right', { ...at, who: ADAM, may: 'read' }, { known: first.written, agreed: {} } as never)
      expect(((again as any).output.people as any[]).filter(({ mail }) => mail === ADAM)).toMatchObject([{ may: 'read' }])
      await w.agreed('take-right-away', { ...at, who: ADAM })
    }
  })
})

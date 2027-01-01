import { describe, expect, test } from 'bun:test'
import type { ReadTicket } from './client.ts'
import { isNumbered, numbersTickets, ticketKeyIn, withFormerKeys } from './keys.ts'

const jira = { kind: 'jira_cloud', key: 'SHOP' } as const
const linear = { kind: 'linear', key: 'ENG' } as const
const azure = { kind: 'azure_devops', key: 'Shop' } as const
const github = { kind: 'github_issues', key: 'Shop.Web' } as const
const gitlab = { kind: 'gitlab_issues', key: 'Contoso/apps/shop' } as const

describe('the key of a ticket as people say it', () => {
  test('in Jira and in Linear it is written large', () => {
    expect(ticketKeyIn(linear, ' eng-14 ')).toBe('ENG-14')
    expect([numbersTickets('linear'), numbersTickets('jira_cloud'), numbersTickets('github_issues')]).toEqual([false, false, true])
    expect(ticketKeyIn(jira, ' shop-14 ')).toBe('SHOP-14')
    expect(ticketKeyIn(jira, '#14')).toBe('#14')
  })
  test('in Azure DevOps it is a number of the whole organisation', () => {
    for (const said of ['14', '#14', ' #14 ']) expect(ticketKeyIn(azure, said)).toBe('#14')
    for (const said of ['shop#14', '&14', 'SHOP-14', '#x']) expect(ticketKeyIn(azure, said)).toBe(said)
  })
  test('in GitHub it may be said without its repository, or with the owner in front', () => {
    for (const said of ['14', '#14', 'shop.web#14', 'contoso/Shop.Web#14']) expect(ticketKeyIn(github, said)).toBe('Shop.Web#14')
    for (const said of ['web#14', 'shop#14', 'contoso/shop#14', 'SHOP-14', 'shop.web/x#14', '&14']) expect(ticketKeyIn(github, said)).toBe(said)
  })
  test('in GitLab it may be said short, and an epic belongs to a group above', () => {
    for (const said of ['14', '#14', 'shop#14', 'APPS/shop#14', 'contoso/apps/shop#14', 'gitlab/contoso/apps/shop#14']) expect(ticketKeyIn(gitlab, said)).toBe('Contoso/apps/shop#14')
    expect(ticketKeyIn(gitlab, '&5')).toBe('Contoso/apps&5')
    expect(ticketKeyIn(gitlab, 'contoso/APPS&5')).toBe('Contoso/apps&5')
    expect(ticketKeyIn(gitlab, 'contoso&5')).toBe('Contoso&5')
    for (const said of ['hop#14', 'fabrikam/shop#14', 'shop&5', 'fabrikam&5']) expect(ticketKeyIn(gitlab, said)).toBe(said)
  })
  test('a number is no key of Jira', () => {
    for (const said of ['14', '#14', 'shop#14', 'a/b&5']) expect(isNumbered(said)).toBe(true)
    for (const said of ['SHOP-14', 'shop#', 'shop#x', 'shop #14']) expect(isNumbered(said)).toBe(false)
  })
})

describe('the keys of a ticket whose project was called otherwise', () => {
  const ticket = (more: Partial<ReadTicket> = {}) => ({ key: 'WEB-4', createdAt: new Date('2026-01-01T00:00:00Z'), history: [], ...more }) as unknown as ReadTicket
  const tracker = (formerKeys?: Array<{ key: string; until: string }>) => ({ key: 'WEB', config: { formerKeys } }) as unknown as Parameters<typeof withFormerKeys>[1]
  test('each former name, the newest first; none that the ticket never had', () => {
    const [shop, store] = [{ key: 'SHOP', until: '2026-06-01T00:00:00.000Z' }, { key: 'STORE', until: '2026-09-01T00:00:00.000Z' }]
    expect(withFormerKeys(ticket(), tracker([shop, store])).history).toEqual([{ at: store.until, what: 'key', from: 'STORE-4', to: 'WEB-4' }, { at: shop.until, what: 'key', from: 'SHOP-4', to: 'STORE-4' }])
    // made after the first name was over
    expect(withFormerKeys(ticket({ createdAt: new Date('2026-07-01T00:00:00Z') }), tracker([shop, store])).history.map((h) => h.from)).toEqual(['STORE-4'])
    // the tracker says it itself
    const said = [{ at: '2026-06-01T00:00:00.000Z', what: 'key' as const, from: 'SHOP-4', to: 'WEB-4' }]
    expect(withFormerKeys(ticket({ history: said }), tracker([shop])).history).toEqual(said)
    expect(withFormerKeys(ticket({ key: 'WEB' }), tracker([shop])).history).toEqual([])
    const same = ticket()
    expect(withFormerKeys(same, tracker())).toBe(same)
  })
})

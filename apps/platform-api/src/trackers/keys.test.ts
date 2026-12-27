import { describe, expect, test } from 'bun:test'
import { isNumbered, ticketKeyIn } from './keys.ts'

const jira = { kind: 'jira_cloud', key: 'SHOP' } as const
const azure = { kind: 'azure_devops', key: 'Shop' } as const
const github = { kind: 'github_issues', key: 'Shop.Web' } as const
const gitlab = { kind: 'gitlab_issues', key: 'Contoso/apps/shop' } as const

describe('the key of a ticket as people say it', () => {
  test('in Jira it is written large', () => {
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

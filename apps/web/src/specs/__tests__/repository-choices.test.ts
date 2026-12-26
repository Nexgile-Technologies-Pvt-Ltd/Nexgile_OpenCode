/** Which repositories the Repositories tab of a project offers (SPC-16), and what it calls them. */
import { describe, expect, test } from 'bun:test'
import { repositoryChoices } from '../../shell/repository-choices'
import { keptOpenWithoutRow, searchFinding } from '../components/RepositoryPicker'

const repo = (id: string, fullName: string, host = 'github.com', canPush = true, provider: 'github' | 'gitlab' | 'generic' = 'github') => ({ id, provider, fullName, host, canPush })
const offered = (repositories: ReturnType<typeof repo>[], connected: string[] = []) => repositoryChoices(repositories, new Set(connected)).map(r => [r.id, r.name])

describe('repositoryChoices', () => {
  test('one of the same name on two hosts says where it is; the others are only their name', () => {
    expect(offered([repo('1', 'shop/web'), repo('2', 'Shop/web', 'bitbucket.contoso.test'), repo('3', 'shop/api')])).toEqual([
      ['1', 'shop/web (github.com)'],
      ['2', 'Shop/web (bitbucket.contoso.test)'],
      ['3', 'shop/api'],
    ])
  })

  test('a repository that several connections list is offered once, by the connection that may push', () => {
    expect(offered([repo('1', 'shop/web', 'bitbucket.org', false), repo('2', 'shop/web', 'bitbucket.org'), repo('3', 'shop/web', 'bitbucket.org')])).toEqual([['2', 'shop/web']])
  })

  test('a connection that Specs can read goes before one to a Git server that lists nothing itself', () => {
    const server = repo('1', 'shop/web', 'git.contoso.test', true, 'generic')
    const gitlab = repo('2', 'shop/web', 'git.contoso.test', false, 'gitlab')
    for (const both of [[server, gitlab], [gitlab, server]]) expect(offered(both)).toEqual([['2', 'shop/web']])
    expect(offered([server])).toEqual([['1', 'shop/web']])
  })

  test('of two connections that can do the same, the one that another project uses is offered, so that both have one and the same repository', () => {
    const both = [repo('1', 'shop/web', 'git.contoso.test'), repo('2', 'shop/web', 'git.contoso.test')]
    const ids = (elsewhere: string[], repositories = both) => repositoryChoices(repositories, new Set(), new Set(elsewhere)).map(r => r.id)
    expect(ids(['2'])).toEqual(['2'])
    expect(ids(['1'])).toEqual(['1'])
    expect(ids(['2'], [both[0]!, { ...both[1]!, canPush: false }])).toEqual(['1'])
  })

  test('one that the project has is not offered, through another connection neither', () => {
    expect(offered([repo('1', 'shop/web', 'bitbucket.org'), repo('2', 'shop/web', 'bitbucket.org'), repo('3', 'shop/web')], ['1'])).toEqual([['3', 'shop/web']])
  })
})

test('the search counts what the choice below it offers, not what the project has already', () => {
  const [mine, sameElsewhere, other] = [repo('1', 'shop/web'), repo('2', 'shop/web'), repo('3', 'shop/api')]
  const finding = (found: ReturnType<typeof repo>[], hasMore = false) => {
    const { key, count } = searchFinding(found, hasMore, new Set(['1']))
    return [key.split('.').pop(), count]
  }
  expect(finding([])).toEqual(['searchNone', 0])
  expect(finding([mine, sameElsewhere, other])).toEqual(['searchFound', 1])
  expect(finding([mine, sameElsewhere, other], true)).toEqual(['searchMore', 1])
  expect(finding([mine, sameElsewhere])).toEqual(['searchConnected', 0])
  expect(finding([mine, sameElsewhere], true)).toEqual(['searchConnectedMore', 0])
})

test('uploaded code that the agent keeps open is named, as it takes one of the places and has no row in the table', () => {
  expect(keptOpenWithoutRow([
    { provider: 'github', agentReads: 'kept_open', fullName: 'shop/web' },
    { provider: 'import', agentReads: 'kept_open', fullName: 'upload/Card-system' },
    { provider: 'import', agentReads: 'when_needed', fullName: 'database/Ledger' },
  ])).toEqual(['upload/Card-system'])
})

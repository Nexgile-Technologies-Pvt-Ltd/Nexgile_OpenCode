/** Which repositories the Repositories tab of a project offers (SPC-16), and what it calls them. */
import { describe, expect, test } from 'bun:test'
import { repositoryChoices } from '../components/RepositoryPicker'

const repo = (id: string, fullName: string, host = 'github.com', canPush = true) => ({ id, fullName, host, canPush })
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

  test('one that the project has is not offered, through another connection neither', () => {
    expect(offered([repo('1', 'shop/web', 'bitbucket.org'), repo('2', 'shop/web', 'bitbucket.org'), repo('3', 'shop/web')], ['1'])).toEqual([['3', 'shop/web']])
  })
})

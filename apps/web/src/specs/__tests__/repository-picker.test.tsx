/** QAL-1: "Connect a repository" has the only one there is chosen already. */
import { describe, expect, test } from 'bun:test'
import type { Repository } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { RepositoryPicker } from '../components/RepositoryPicker'
import { ORG_ID, project, render } from './fixtures'

const org: CurrentOrg = { orgId: ORG_ID, slug: 'acme', name: 'Acme', role: 'owner', personal: false }
const repo = (id: string, fullName: string) => ({ id, provider: 'github', fullName, host: 'github.com', canPush: true }) as Repository

type Given = Partial<Parameters<typeof RepositoryPicker>[0]>
const form = (of: Given): string =>
  render(<RepositoryPicker org={org} project={project()} client={{ call: () => new Promise(() => undefined) } as never} repositories={[repo('1', 'shop/web')]} connected={new Set()} elsewhere={new Map()} truncated={false} isFirst={false} foldsFolders onConnected={() => undefined} {...of} />)

function chosen(of: Given): string | null {
  const html = form(of)
  const option = html.match(/<option[^>]*selected=""[^>]*>/)?.[0]
  expect(option, html).toBeDefined()
  return option!.match(/value="([^"]*)"/)?.[1] ?? null
}

describe('the repository that is chosen when the form opens', () => {
  test('the only one', () => expect(chosen({})).toBe('1'))
  test('none of two', () => expect(chosen({ repositories: [repo('1', 'shop/web'), repo('2', 'shop/api')] })).toBe(''))
  test('none for a second connection: the project has its code already', () => {
    expect(chosen({ repositories: [repo('1', 'shop/web'), repo('2', 'shop/api')], connected: new Set(['2']) })).toBe('')
  })
  test('none that another project uses: that is said, and somebody decides it', () => expect(chosen({ elsewhere: new Map([['1', ['Payments']]]) })).toBe(''))
  test('none of a list that goes on', () => expect(chosen({ truncated: true })).toBe(''))
})

describe('what the form asks', () => {
  test('of a project without any: which one has its code, and not that none is connected', () => {
    const first = form({ isFirst: true })
    expect(first).toContain('Which repository has the code of this project?')
    expect(first).toContain('Your Git account is connected. Choose the repository here')
    expect(form({})).toContain('Connect a repository')
    expect(form({})).not.toContain('data-connect-first')
  })
  test('its two folders stay closed', () => {
    expect(form({})).toMatch(/<details data-connect-folders="">/)
    expect(form({ foldsFolders: false })).not.toContain('<details')
  })
})

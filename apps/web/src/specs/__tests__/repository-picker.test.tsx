/** QAL-1: "Connect a repository" has the only one there is chosen already. */
import { describe, expect, test } from 'bun:test'
import type { Repository } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { RepositoryPicker } from '../components/RepositoryPicker'
import { ORG_ID, project, render } from './fixtures'

const org: CurrentOrg = { orgId: ORG_ID, slug: 'acme', name: 'Acme', role: 'owner', personal: false }
const repo = (id: string, fullName: string) => ({ id, provider: 'github', fullName, host: 'github.com', canPush: true }) as Repository

function chosen(of: Partial<Parameters<typeof RepositoryPicker>[0]>): string | null {
  const html = render(<RepositoryPicker org={org} project={project()} client={{ call: () => new Promise(() => undefined) } as never} repositories={[repo('1', 'shop/web')]} connected={new Set()} elsewhere={new Map()} truncated={false} isOldSystem={false} onConnected={() => undefined} {...of} />)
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

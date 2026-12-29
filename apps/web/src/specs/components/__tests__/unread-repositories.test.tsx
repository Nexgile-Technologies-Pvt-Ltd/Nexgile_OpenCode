/**
 * QAL-2: what is said while a repository of the project cannot be read: which, why, since when, and who can repair it. That the pages show it,
 * and take it away again, runs in the browser (`e2e/specs/specs-repository-unread.e2e.ts`).
 */
import { afterAll, beforeAll, describe, expect, setSystemTime, test } from 'bun:test'
import type { SpecProjectRepository } from '@nexgile/platform-client'
import { project, render, textOf } from '../../__tests__/fixtures'
import { RepairUnread, WhyUnread } from '../ConnectedRepositories'
import { UnreadRepositories, type UnreadRepositoriesProps, type UnreadRepository } from '../UnreadRepositories'

const NOW = '2026-12-21T12:00:00.000Z'
beforeAll(() => setSystemTime(new Date(NOW)))
afterAll(() => setSystemTime())

const one = (o: Partial<UnreadRepository> = {}): UnreadRepository => ({ repository: 'acme/shop', why: 'removed', since: '2026-12-21T11:00:00.000Z', ...o })
const OWNER = { slug: 'acme', role: 'owner' } as const
const draw = (unread: readonly UnreadRepository[], props: Partial<UnreadRepositoriesProps> = {}) => render(<UnreadRepositories unread={unread} org={OWNER} project={project()} {...props}>What stands here is from before.</UnreadRepositories>)

describe('a repository that cannot be read', () => {
  test('nothing is said while all can be read', () => {
    expect(draw([])).toBe('')
  })

  test('each reason in its own words, with when it began', () => {
    expect(textOf(draw([one()]))).toMatch(/^Nexgile cannot read a repository of this project now acme\/shop left its Git connection today at \d{1,2}:\d{2}.*?\. What stands here is from before\. Open the Git settings It does not come back: take it out of this project$/)
    expect(textOf(draw([one({ why: 'suspended', since: '2026-12-20T11:00:00.000Z' })]))).toMatch(/The GitHub App was suspended on GitHub yesterday at .*, so acme\/shop cannot be read\./)
    expect(textOf(draw([one({ why: 'refused', since: null })]))).toContain('The Git host refuses the access token of acme/shop.')
    expect(textOf(draw([one({ since: null })]))).toContain('acme/shop cannot be read.')
  })

  test('only who can repair it has the links', () => {
    const viewer = draw([one()], { org: { slug: 'acme', role: 'viewer' }, project: project({ allowed: ['project.view'] }) })
    expect(textOf(viewer)).toContain('An owner or admin can repair this in Settings, Git.')
    expect(viewer).not.toContain('<a ')
    const admin = draw([one()], { org: { slug: 'acme', role: 'admin' } })
    expect(admin).toContain('href="/o/acme/settings/git"')
    expect(admin).toContain('data-unread-take-out')
    // it comes back when the app is not suspended any more: nothing to take out
    expect(draw([one({ why: 'suspended' })])).not.toContain('data-unread-take-out')
  })

  test('of many the first five are named, the others are counted; a name that looks like markup stays a name', () => {
    const many = draw(Array.from({ length: 1_205 }, (_, i) => one({ repository: `acme/r${i}` })))
    expect(many.match(/data-unread-why/g)).toHaveLength(5)
    expect(textOf(many)).toContain('Nexgile cannot read 1,205 repositories of this project now')
    expect(textOf(many)).toContain('And 1,200 more')
    expect(draw([one({ repository: 'acme/<b>x</b>' })])).not.toContain('<b>')
  })
})

test('the list of the project’s repositories says why; an older server says only that it left', () => {
  const say = (r: Pick<SpecProjectRepository, 'removed' | 'unread'>) => textOf(render(<WhyUnread repository={r} />))
  expect(say({ removed: false })).toBe('')
  expect(say({ removed: false, unread: null })).toBe('')
  expect(say({ removed: true })).toBe('No longer in its Git connection')
  expect(say({ removed: false, unread: { why: 'removed', since: NOW } })).toBe('No longer in its Git connection')
  expect(say({ removed: false, unread: { why: 'suspended', since: NOW } })).toBe('The GitHub App is suspended on GitHub, so it cannot be read')
  expect(say({ removed: false, unread: { why: 'refused', since: null } })).toBe('The Git host refuses its access token, so it cannot be read')
})

test('under that list: who can repair it has the way there, everybody else reads who can; nothing while all can be read', () => {
  const say = (repositories: Pick<SpecProjectRepository, 'removed' | 'unread'>[], role: 'owner' | 'editor' = 'owner') => render(<RepairUnread org={{ slug: 'acme', role }} repositories={repositories} />)
  expect(say([])).toBe('')
  expect(say([{ removed: false }, { removed: false, unread: null }])).toBe('')
  for (const r of [{ removed: true }, { removed: false, unread: { why: 'suspended' as const, since: NOW } }, { removed: false, unread: { why: 'refused' as const, since: null } }]) {
    expect(say([{ removed: false }, r])).toContain('href="/o/acme/settings/git"')
    expect(textOf(say([{ removed: false }, r]))).toBe('Open the Git settings')
    expect(textOf(say([{ removed: false }, r], 'editor'))).toBe('An owner or admin can repair this in Settings, Git.')
    expect(say([{ removed: false }, r], 'editor')).not.toContain('<a ')
  }
})

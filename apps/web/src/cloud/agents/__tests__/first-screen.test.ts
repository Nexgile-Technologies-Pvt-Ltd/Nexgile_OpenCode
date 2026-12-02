/**
 * WEB-05 step 2: the first screen of a workspace page (cloud/agents/first-screen.ts): the project of the main
 * repository's checkout unless the address already names a screen.
 */
import { describe, expect, test } from 'bun:test'
import type { CloudRepositoryStatus } from '@nexgile/shared/protocol'
import { firstScreenRoute, hasAppRoute, hrefWithRoute, mainCheckout, projectRoute, projectsOf } from '../first-screen'
import { workspace } from './fixtures'

function checkout(nameWithOwner: string, path: string): CloudRepositoryStatus {
  return { nameWithOwner, path, state: 'ready', lastFetchedAt: null } as CloudRepositoryStatus
}

const HELLO = checkout('acme-dev/hello-world', '/workspace/repos/hello-world')
const SPECS = checkout('acme-dev/specs-demo', '/workspace/repos/specs-demo')
const PROJECTS = [
  { config: { slug: 'specs-demo', workingDirectory: '/workspace/repos/specs-demo' } },
  { config: { slug: 'hello-world-2', workingDirectory: '/workspace/repos/hello-world/' } },
  { config: { slug: 'scratch' } },
]

const twoRepos = (first: string, second: string) =>
  workspace({
    repositories: [
      { id: '00000000-0000-4000-8000-0000000000a1', fullName: first, removed: false },
      { id: '00000000-0000-4000-8000-0000000000a2', fullName: second, removed: false },
    ],
  })

describe('hasAppRoute', () => {
  test('a route or panels query names a screen; anything else does not', () => {
    expect(hasAppRoute('?route=settings')).toBe(true)
    expect(hasAppRoute('?panels=abc')).toBe(true)
    expect(hasAppRoute('')).toBe(false)
    expect(hasAppRoute('?route=')).toBe(false)
    expect(hasAppRoute('?other=1')).toBe(false)
  })
})

describe('mainCheckout', () => {
  test('the checkout of the platform’s first repository, matched without case', () => {
    expect(mainCheckout(twoRepos('acme-dev/specs-demo', 'acme-dev/hello-world'), [HELLO, SPECS])).toBe(SPECS)
    expect(mainCheckout(twoRepos('ACME-DEV/Hello-World', 'acme-dev/specs-demo'), [SPECS, HELLO])).toBe(HELLO)
  })

  test('a removed repository is not the main one', () => {
    const ws = twoRepos('acme-dev/specs-demo', 'acme-dev/hello-world')
    ws.repositories[0]!.removed = true
    expect(mainCheckout(ws, [SPECS, HELLO])).toBe(HELLO)
  })

  test('without the workspace, or with no checkout of its main repository: the runner’s first', () => {
    expect(mainCheckout(null, [SPECS, HELLO])).toBe(SPECS)
    expect(mainCheckout(twoRepos('acme-dev/other', 'acme-dev/hello-world'), [SPECS, HELLO])).toBe(SPECS)
  })

  test('no checkouts: none', () => {
    expect(mainCheckout(workspace(), null)).toBeNull()
    expect(mainCheckout(workspace(), [])).toBeNull()
  })
})

describe('firstScreenRoute', () => {
  test('the project whose folder is the main checkout’s (a trailing slash or backslashes are the same folder)', () => {
    const ws = twoRepos('acme-dev/hello-world', 'acme-dev/specs-demo')
    expect(firstScreenRoute({ search: '', workspace: ws, repositories: [SPECS, HELLO], projects: PROJECTS })).toBe('projects/project/hello-world-2')
    const windowsy = [{ config: { slug: 'win', workingDirectory: '\\workspace\\repos\\hello-world' } }]
    expect(firstScreenRoute({ search: '', workspace: ws, repositories: [HELLO], projects: windowsy })).toBe('projects/project/win')
  })

  test('a route in the address wins (a notification link)', () => {
    expect(firstScreenRoute({ search: '?route=projects/project/specs-demo', workspace: workspace(), repositories: [HELLO], projects: PROJECTS })).toBeNull()
  })

  test('no checkout yet, or no project for it: the address is left as it is', () => {
    expect(firstScreenRoute({ search: '', workspace: workspace(), repositories: null, projects: PROJECTS })).toBeNull()
    expect(firstScreenRoute({ search: '', workspace: workspace(), repositories: [checkout('acme-dev/hello-world', '/elsewhere')], projects: PROJECTS })).toBeNull()
    expect(firstScreenRoute({ search: '', workspace: workspace(), repositories: [HELLO], projects: [] })).toBeNull()
  })

  test('a project slug is put in the route as it is (the shared app’s routes)', () => {
    expect(projectRoute('hello-world')).toBe('projects/project/hello-world')
  })
})

describe('hrefWithRoute', () => {
  test('sets route and keeps the rest of the address', () => {
    const href = hrefWithRoute('https://app.example.test/o/acme-dev/agents/w/w1?x=1#top', 'projects/project/hello-world')
    const url = new URL(href)
    expect(url.pathname).toBe('/o/acme-dev/agents/w/w1')
    expect(url.searchParams.get('x')).toBe('1')
    expect(url.searchParams.get('route')).toBe('projects/project/hello-world')
    expect(url.hash).toBe('#top')
  })

  test('replaces a route already there', () => {
    const url = new URL(hrefWithRoute('https://app.example.test/w?route=old', 'projects/project/new'))
    expect(url.searchParams.getAll('route')).toEqual(['projects/project/new'])
  })
})

describe('projectsOf', () => {
  test('keeps what looks like a project, drops anything else', () => {
    expect(projectsOf(null)).toEqual([])
    expect(projectsOf({ config: { slug: 'x' } })).toEqual([])
    expect(projectsOf([null, 1, {}, { config: {} }, { config: { slug: 3 } }, { config: { slug: 'ok' } }])).toEqual([{ config: { slug: 'ok' } }])
  })
})

/**
 * MCH-4: what New workspace says of the environment it takes, what an open workspace says of a newer version, and what "Start fresh" keeps and
 * leaves. Pressing is in `apps/web/e2e/workspace-environment.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { PlatformApiError, WORKSPACE_NAME_MAX, type EnvironmentChoice, type EnvironmentVersion, type WorkspaceEnvironment } from '@nexgile/platform-client'
import { build } from '../../../settings/__tests__/environments-fixtures'
import { beganWords, choiceSays, environmentPath, freshLists, freshProblem, isNotNow, newerWords, nextName, NOT_NOW_MS, sayNotNow, type Said } from '../workspace-environment'

const words = en as Record<string, string>
// The names stand between signs that keep their direction apart (display.ts): they are left out here
const say = ({ key, values = {} }: Said): string => {
  const text = words[key] ?? words[`${key}_${values.count === 1 ? 'one' : 'other'}`]
  if (text === undefined) throw new Error(`No words for ${key}`)
  return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name] ?? `{{${name}}}`)).replace(/[\u2066-\u2069]/g, '')
}
const repositories = [{ id: 'r1', fullName: 'acme/shop-demo' }, { id: 'r2', fullName: 'acme/tools' }, { id: 'r3', fullName: 'acme/docs' }]
const version = (number: number, over: Partial<EnvironmentVersion> = {}): EnvironmentVersion => ({
  id: 'e1',
  name: 'shop-demo',
  folder: '',
  repositories: [{ id: 'r1', fullName: 'acme/shop-demo', removed: false }] as EnvironmentVersion['repositories'],
  build: build({ number }),
  pinned: false,
  ...over,
})
const choice = (over: Partial<EnvironmentChoice>): EnvironmentChoice => ({ environment: null, cloned: [], coming: null, ...over })
const said = (c: EnvironmentChoice, isElsewhere = false) => {
  const { title, hints } = choiceSays(c, repositories, isElsewhere)
  return [say(title), ...hints.map(say)].join(' | ')
}

describe('a new workspace', () => {
  test('names the version it starts from, and what is cloned besides', () => {
    expect(said(choice({ environment: version(14) }))).toBe('shop-demo, version 14 | What it installs is there from the start, and the newest code is fetched.')
    expect(said(choice({ environment: version(14), cloned: ['r2'] }))).toContain('acme/tools is not part of it and is cloned at the start.')
    expect(said(choice({ environment: version(14), cloned: ['r2', 'r3'] }))).toContain('acme/tools and acme/docs are not part of it and are cloned at the start.')
    expect(choiceSays(choice({ environment: version(14) }), repositories, false).shows).toEqual({ id: 'e1', number: 14 })
  })

  test('says that a person chose an older version', () => {
    expect(said(choice({ environment: version(13, { pinned: true }) }))).toContain('Somebody chose this version')
  })

  test('says why it starts without one', () => {
    const coming = { id: 'e1', name: 'shop-demo', folder: '', repositories: version(1).repositories }
    expect(said(choice({}))).toStartWith('None | Nothing is built ahead for this choice.')
    expect(said(choice({ coming: { ...coming, building: true } }))).toStartWith('None | shop-demo is being built for the first time.')
    expect(said(choice({ coming: { ...coming, building: false } }))).toStartWith('None | No version of shop-demo went well yet')
    expect(choiceSays(choice({ coming: { ...coming, building: true } }), repositories, false).shows).toEqual({ id: 'e1' })
  })

  test('on a machine of the customer there is none, whatever is built', () => {
    expect(said(choice({ environment: version(14), cloned: ['r2'] }), true)).toBe('None | Environments are built in our cloud, so a workspace on a machine of your own starts without one.')
    expect(choiceSays(choice({ environment: version(14) }), repositories, true).shows).toBeNull()
  })
})

describe('an open workspace', () => {
  const of = (began: WorkspaceEnvironment['began'], newer: EnvironmentVersion | null) => ({ began, newer })
  test('what it began with', () => {
    expect(say(beganWords(of({ ...version(13), gone: false }, null)))).toBe('Began with shop-demo, version 13')
    expect(say(beganWords(of({ ...version(13), gone: true }, null)))).toBe('Began with shop-demo, version 13. That environment was deleted since.')
    expect(say(beganWords(of(null, null)))).toBe('Began without an environment')
  })

  test('what is newer: a version, another environment, or the first one', () => {
    expect(newerWords(of({ ...version(13), gone: false }, null))).toBeNull()
    expect(say(newerWords(of({ ...version(13), gone: false }, version(14)))!)).toBe('There is a newer version of the environment shop-demo: 14. This workspace began with version 13.')
    expect(say(newerWords(of({ ...version(13), gone: false }, version(2, { id: 'e2', name: 'shop and tools' })))!)).toBe('There is a newer environment for this code: shop and tools, version 2. This workspace began with shop-demo, version 13.')
    expect(say(newerWords(of(null, version(1)))!)).toBe('There is an environment for this code now: shop-demo, version 1. This workspace began without one.')
  })

  test('an environment without a name is called by its repositories', () => {
    expect(say(newerWords(of(null, version(1, { name: null, repositories: [{ id: 'r1', fullName: 'acme/night-bench', removed: false }] as EnvironmentVersion['repositories'] })))!)).toContain('now: night-bench, version 1')
  })

  test('its page is found by the environment and the version', () => {
    expect(environmentPath('acme dev', 'e1', 14)).toBe('/o/acme%20dev/settings/environments?environment=e1&version=14')
    expect(environmentPath('acme', 'e1')).toBe('/o/acme/settings/environments?environment=e1')
  })
})

describe('Start fresh', () => {
  const none = { people: 0, secrets: 0, skills: 0, ruleSets: 0, connections: 0, removed: 0 }
  const repos = [{ fullName: 'acme/shop-demo', removed: false }, { fullName: 'acme/gone', removed: true }]

  test('says only of what is there that it comes along', () => {
    const { keeps, leaves } = freshLists(none, repos)
    expect(keeps.map(say)).toEqual(['The repositories with their newest code: acme/shop-demo', 'The size, the time until it stops by itself and the time zone'])
    expect(leaves.map(say)).toEqual([
      'Changes that were not pushed: push them first if you need them',
      'Its chats, workstreams and tasks',
      'What somebody installed or signed in to by hand',
      'Automations, previews and API tokens that were made for it',
    ])
  })

  test('counts people, secrets, skills and rule sets, and what does not come along', () => {
    const { keeps, leaves } = freshLists({ people: 1, secrets: 3, skills: 2, ruleSets: 1, connections: 1, removed: 1 }, repos)
    expect(keeps.slice(2).map(say)).toEqual(['1 person who has access', '3 secrets of the workspace', '2 skills from the library', '1 rule set'])
    expect(leaves.slice(4).map(say)).toEqual([
      '1 AI connection that is open for chosen workspaces only: the new one has to be added in the AI settings',
      '1 repository that is not connected any more',
    ])
  })

  test('proposes the next name, never a longer one than a name may be', () => {
    expect(nextName('shop-demo')).toBe('shop-demo 2')
    expect(nextName('shop-demo 2')).toBe('shop-demo 3')
    expect(nextName('shop-demo 9999')).toBe('shop-demo 10000')
    expect(nextName('shop-demo 10000')).toBe('shop-demo 10000 2')
    expect(nextName('shop2')).toBe('shop2 2')
    expect(nextName('2')).toBe('2 2')
    for (const name of ['x'.repeat(WORKSPACE_NAME_MAX), `${'x'.repeat(WORKSPACE_NAME_MAX - 2)} 9`, '🛒'.repeat(Math.floor(WORKSPACE_NAME_MAX / 2))]) {
      const next = nextName(name)
      expect(next.length).toBeLessThanOrEqual(WORKSPACE_NAME_MAX)
      expect(next).toMatch(/ \d+$/)
      expect(next).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/)
    }
  })

  test('a refusal ends the dialog when there is nothing to start from, and can be tried again otherwise', () => {
    const refused = (status: number, code: 'conflict' | 'forbidden' | 'rate_limited', reason: string) => freshProblem(new PlatformApiError({ status, code, message: 'x', details: { reason } } as never))
    expect(refused(409, 'conflict', 'nothing_newer')).toEqual({ key: 'cloud.workspace.environment.fresh.over', isOver: true })
    expect(refused(403, 'forbidden', 'not_workspace_owner')).toEqual({ key: 'cloud.workspace.environment.fresh.notOwner', isOver: true })
    const other = freshProblem(new TypeError('Failed to fetch'))
    expect(other.isOver).toBeUndefined()
    expect(words[other.key]).toBeString()
  })
})

describe('"Not now"', () => {
  const page = () => {
    const kept = new Map<string, string>()
    return { storage: () => ({ getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) }) } as never
  }
  test('is kept a week for that workspace alone', () => {
    const p = page()
    const now = 1_800_000_000_000
    expect(isNotNow(p, 'w1', now)).toBe(false)
    sayNotNow(p, 'w1', now)
    expect(isNotNow(p, 'w1', now + NOT_NOW_MS - 1)).toBe(true)
    expect(isNotNow(p, 'w1', now + NOT_NOW_MS)).toBe(false)
    expect(isNotNow(p, 'w2', now)).toBe(false)
  })
  test('survives a clock that was wrong, and what somebody else wrote there', () => {
    const p = page()
    const now = 1_800_000_000_000
    sayNotNow(p, 'w1', now + 400 * 86_400_000)
    expect(isNotNow(p, 'w1', now)).toBe(false)
    const broken = { storage: () => ({ getItem: () => '{"a":[1]}', setItem: () => undefined, removeItem: () => undefined }) } as never
    expect(isNotNow(broken, 'w1', now)).toBe(false)
  })
})

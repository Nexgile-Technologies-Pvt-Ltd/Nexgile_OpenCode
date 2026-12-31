/**
 * PLT-05 step 5: the named permission sets. Every set stays within the App's registration; only `runner` and its two smaller
 * ones (PRQ-6) may be handed to a runner, and it holds no checks write (so a runner cannot forge the drift check); `workflows` is never
 * asked for. The registration matches infra/dev/github-app-manifest.json and docs/cloud/github-app.md.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { APP_EVENTS, APP_PERMISSIONS, OPTIONAL_PERMISSIONS, PERMISSION_SETS, permissionProblem, permissionsOf, RUNNER_PERMISSION_SETS, TOKEN_PERMISSIONS, withinLevel } from './permission-sets.ts'

const ROOT = join(import.meta.dir, '../../../../../..')

describe('permission sets', () => {
  test('every set is within the App registration and names only known permissions', () => {
    for (const [name, set] of Object.entries(PERMISSION_SETS)) {
      expect({ name, problem: permissionProblem(set as Record<string, string>) }).toEqual({ name, problem: null })
      expect(Object.keys(set).every((k) => (TOKEN_PERMISSIONS as readonly string[]).includes(k))).toBe(true)
      // metadata read comes with every token anyway; each set says so
      expect((set as Record<string, string>).metadata).toBe('read')
    }
  })

  test('the sets of the issue, exactly', () => {
    expect(PERMISSION_SETS.runner).toEqual({ contents: 'write', pull_requests: 'write', issues: 'write', checks: 'read', statuses: 'read', actions: 'read', metadata: 'read' })
    expect(PERMISSION_SETS.drift_check).toEqual({ checks: 'write', contents: 'read', pull_requests: 'read', issues: 'write', metadata: 'read' })
    expect(PERMISSION_SETS.spec_export).toEqual({ contents: 'write', pull_requests: 'write', metadata: 'read' })
    expect(PERMISSION_SETS.spec_pr_sync).toEqual({ pull_requests: 'read', checks: 'read', statuses: 'read', contents: 'read', metadata: 'read' })
    expect(PERMISSION_SETS.spec_link_check).toEqual({ contents: 'read', metadata: 'read' })
    expect(PERMISSION_SETS.repository_sync).toEqual({ metadata: 'read' })
    expect(PERMISSION_SETS.repository_read).toEqual({ contents: 'read', metadata: 'read' })
    expect(PERMISSION_SETS.person_access).toEqual({ metadata: 'read' })
    // PRQ-1: what writes comments cannot write code; the one call of GitHub that needs both has a token of its own
    expect(PERMISSION_SETS.review).toEqual({ checks: 'write', pull_requests: 'write', issues: 'write', contents: 'read', metadata: 'read' })
    expect(PERMISSION_SETS.review_resolve).toEqual({ pull_requests: 'write', contents: 'write', metadata: 'read' })
  })

  test('only the runner set and what is smaller go to a runner; it has no checks write and no workflows', () => {
    expect(RUNNER_PERMISSION_SETS).toEqual(['runner', 'runner_talk', 'runner_read'])
    for (const set of RUNNER_PERMISSION_SETS) expect(permissionProblem(permissionsOf(set), { purpose: 'runner' })).toBeNull()
    // PRQ-6: neither can write to a repository
    expect(PERMISSION_SETS.runner_talk).toEqual({ ...PERMISSION_SETS.runner, contents: 'read' })
    expect(PERMISSION_SETS.runner_read).toEqual({ contents: 'read', metadata: 'read' })
    expect(PERMISSION_SETS.runner.checks).toBe('read')
    expect('workflows' in PERMISSION_SETS.runner).toBe(false)
    expect(permissionProblem(permissionsOf('drift_check'), { purpose: 'runner' })).toContain('checks: write, more than a runner may hold')
    expect(permissionProblem({ checks: 'write' }, { purpose: 'runner' })).toContain('more than a runner may hold')
  })

  test('one set alone may make a repository (BLD-8), when the installation was granted it, and no runner', () => {
    expect(PERMISSION_SETS.repository_create).toEqual({ repository_creation: 'write', metadata: 'read' })
    // the App works without it: it is not in the registration
    expect(Object.keys(APP_PERMISSIONS)).not.toContain('repository_creation')
    expect(Object.entries(PERMISSION_SETS).filter(([, set]) => 'repository_creation' in set).map(([name]) => name)).toEqual(['repository_create'])
    const asks = permissionsOf('repository_create')
    expect(permissionProblem(asks, { granted: { ...APP_PERMISSIONS } })).toContain('repository_creation: write, more than the installation was granted (none)')
    expect(permissionProblem(asks, { granted: { ...APP_PERMISSIONS, repository_creation: 'write' } })).toBeNull()
    expect(permissionProblem(asks, { purpose: 'runner' })).toContain('more than a runner may hold')
  })

  test('what GitHub found (SCN-3) is asked for by its own code alone, one right at a time, when the installation was granted it, and by no set and no runner', () => {
    const found = ['security_events', 'secret_scanning_alerts', 'vulnerability_alerts'] as const
    expect(OPTIONAL_PERMISSIONS).toEqual({ repository_creation: 'write', security_events: 'write', secret_scanning_alerts: 'write', vulnerability_alerts: 'write', deployments: 'read' })
    for (const right of found) {
      expect(Object.keys(APP_PERMISSIONS)).not.toContain(right)
      expect(Object.entries(PERMISSION_SETS).filter(([, set]) => right in set)).toEqual([])
      expect(permissionProblem({ [right]: 'read', metadata: 'read' }, { granted: { ...APP_PERMISSIONS } })).toContain(`${right}: read, more than the installation was granted (none)`)
      expect(permissionProblem({ [right]: 'write' }, { granted: { ...APP_PERMISSIONS, [right]: 'read' } })).toContain('more than the installation was granted (read)')
      expect(permissionProblem({ [right]: 'write', metadata: 'read' }, { granted: { ...APP_PERMISSIONS, [right]: 'write' } })).toBeNull()
      expect(permissionProblem({ [right]: 'read' }, { purpose: 'runner' })).toContain('more than a runner may hold')
    }
  })

  test('nothing may delete or administer a repository (SCP-9): a person does it on GitHub', () => {
    const everything: Array<readonly [string, Record<string, string>]> = [['the registration', APP_PERMISSIONS], ...Object.entries(PERMISSION_SETS)]
    for (const [name, set] of everything) expect({ name, administration: Object.keys(set).filter((k) => k.includes('administration')) }).toEqual({ name, administration: [] })
    for (const level of ['read', 'write', 'admin']) {
      for (const purpose of ['runner', 'platform'] as const) expect(permissionProblem({ administration: level }, { purpose })).toContain('administration')
      // not even on an installation that was granted it
      expect(permissionProblem({ administration: level }, { granted: { administration: 'admin' } })).toContain('administration')
    }
  })

  test('refusals: workflows, administration, admin level, more than registered, more than granted, nothing', () => {
    expect(permissionProblem({ workflows: 'write' })).toBe('asks for workflows, which the App is not registered with')
    expect(permissionProblem({ administration: 'read' })).toContain('administration')
    expect(permissionProblem({ contents: 'admin' })).toBe('asks for contents: admin (only read or write)')
    expect(permissionProblem({ statuses: 'write' })).toContain("more than the App's registration (read)")
    expect(permissionProblem({ contents: 'write' }, { granted: { contents: 'read', metadata: 'read' } })).toContain('more than the installation was granted (read)')
    expect(permissionProblem({ issues: 'read' }, { granted: { contents: 'read' } })).toContain('more than the installation was granted (none)')
    expect(permissionProblem({})).toBe('asks for no permission')
    // a prototype key is not a permission
    expect(permissionProblem({ ['__proto__']: 'read' } as Record<string, string>)).not.toBeNull()
    expect(permissionProblem(JSON.parse('{"constructor":"read"}'))).not.toBeNull()
  })

  test('withinLevel: read ≤ write ≤ admin; a missing limit allows nothing', () => {
    expect(withinLevel('read', 'read')).toBe(true)
    expect(withinLevel('read', 'write')).toBe(true)
    expect(withinLevel('write', 'read')).toBe(false)
    expect(withinLevel('write', 'admin')).toBe(true)
    expect(withinLevel('read', undefined)).toBe(false)
    expect(withinLevel('owner', 'admin')).toBe(false)
  })

  test('permissionsOf answers a copy', () => {
    const p = permissionsOf('runner')
    p.contents = 'read'
    expect(PERMISSION_SETS.runner.contents).toBe('write')
  })
})

describe('the registration in infra/dev/github-app-manifest.json', () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'infra/dev/github-app-manifest.json'), 'utf8')) as {
    default_permissions: Record<string, string>
    default_events: string[]
    hook_attributes?: { active?: boolean }
    request_oauth_on_install?: boolean
    callback_urls?: string[]
    public?: boolean
  }

  test('the user authorization during installation is on, and GitHub returns to the callback route', () => {
    expect(manifest.request_oauth_on_install).toBe(true)
    expect(manifest.callback_urls?.map((u) => new URL(u).pathname)).toEqual(['/api/v1/git/github/callback'])
    expect(manifest.hook_attributes?.active).toBe(true)
  })

  test('the same permissions as APP_PERMISSIONS, and no workflows', () => {
    expect(manifest.default_permissions).toEqual({ ...APP_PERMISSIONS })
    expect('workflows' in manifest.default_permissions).toBe(false)
  })

  test('the same events as APP_EVENTS', () => {
    expect([...manifest.default_events].sort()).toEqual([...APP_EVENTS].sort())
  })
})

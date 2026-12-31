/**
 * WEB-04 steps 1 and 2: which actions the Agents home offers for each access level and state, who may create a
 * workspace or install the App, the three groups and their order, the paths, and the delete dialog's exact match.
 */
import { describe, expect, test } from 'bun:test'
import { WORKSPACE_ACCESS_LEVELS, WORKSPACE_STATES, type OrgRole, type WorkspaceAccessLevel, type WorkspaceState } from '@nexgile/platform-client'
import {
  activityTime,
  agentsGonePath,
  agentsPath,
  canCreateWorkspace,
  canInstallApp,
  deleteConfirmed,
  groupWorkspaces,
  mayInWorkspace,
  newWorkspacePath,
  takeGoneNotice,
  usagePath,
  workspaceActions,
  workspacePath,
  WORKSPACE_GONE_NOTICE,
} from '../agents-model'
import { inLine, workspace } from './fixtures'

function actions(myAccess: WorkspaceAccessLevel, state: WorkspaceState, desiredState: 'running' | 'stopped' | 'deleted' = state === 'stopped' || state === 'stopping' || state === 'failed' ? 'stopped' : 'running') {
  return workspaceActions({ myAccess, state, desiredState })
}

describe('workspaceActions', () => {
  test('no Start while its owner is gone: the platform refuses it until an admin passes the workspace on', () => {
    const left = { myAccess: 'editor', state: 'stopped', desiredState: 'stopped', owner: { left: true } } as const
    expect(workspaceActions(left)).not.toContain('start')
    expect(workspaceActions({ ...left, owner: { left: false } })).toContain('start')
  })

  test('a stopped workspace: Open and Start for owner, editor and viewer; Start and Delete for manage; Delete for the owner', () => {
    expect(actions('owner', 'stopped')).toEqual(['open', 'start', 'settings', 'delete'])
    expect(actions('editor', 'stopped')).toEqual(['open', 'start'])
    expect(actions('viewer', 'stopped')).toEqual(['open', 'start'])
    expect(actions('manage', 'stopped')).toEqual(['start', 'settings', 'delete'])
  })

  test('a running workspace: Stop for owner, editor and manage, never for a viewer; Open never for manage', () => {
    expect(actions('owner', 'running')).toEqual(['open', 'stop', 'settings', 'delete'])
    expect(actions('editor', 'running')).toEqual(['open', 'stop'])
    expect(actions('viewer', 'running')).toEqual(['open'])
    expect(actions('manage', 'running')).toEqual(['stop', 'settings', 'delete'])
  })

  test('in line for its start (TIM-4) it is not started again, and whoever may stop it takes it out', () => {
    const of = (myAccess: WorkspaceAccessLevel) => workspaceActions(inLine({ myAccess }))
    expect([of('owner'), of('editor'), of('viewer'), of('manage')]).toEqual([['open', 'stop', 'settings', 'delete'], ['open', 'stop'], ['open'], ['stop', 'settings', 'delete']])
  })

  test('on its way to running (pending, provisioning, starting) it can be stopped, not started', () => {
    for (const state of ['pending', 'provisioning', 'starting'] as const) {
      expect(actions('owner', state)).toEqual(['open', 'stop', 'settings', 'delete'])
      expect(actions('manage', state)).toEqual(['stop', 'settings', 'delete'])
    }
  })

  test('an owner or admin of the organisation keeps Stop, Settings and Delete when they are added as an editor or viewer', () => {
    const viewed = { myAccess: 'viewer' as const, state: 'running' as const, desiredState: 'running' as const }
    for (const role of ['owner', 'admin'] as const) {
      expect(workspaceActions(viewed, { role })).toEqual(['open', 'stop', 'settings', 'delete'])
      expect(workspaceActions({ ...viewed, myAccess: 'editor' }, { role })).toEqual(['open', 'stop', 'settings', 'delete'])
      expect(workspaceActions({ ...viewed, state: 'stopped', desiredState: 'stopped' }, { role })).toEqual(['open', 'start', 'settings', 'delete'])
      // One they were not added to: still nothing to open
      expect(workspaceActions({ ...viewed, myAccess: 'manage' }, { role })).toEqual(['stop', 'settings', 'delete'])
    }
    expect(workspaceActions(viewed, { role: 'editor' })).toEqual(['open'])
    expect(workspaceActions({ ...viewed, myAccess: 'editor' }, { role: 'viewer' })).toEqual(['open', 'stop'])
  })

  test('stopping: no Start and no Stop', () => {
    expect(actions('owner', 'stopping')).toEqual(['open', 'settings', 'delete'])
    expect(actions('editor', 'stopping')).toEqual(['open'])
  })

  test('failed: Start (try again) and Delete', () => {
    expect(actions('owner', 'failed')).toEqual(['open', 'start', 'settings', 'delete'])
    expect(actions('manage', 'failed')).toEqual(['start', 'settings', 'delete'])
    expect(actions('viewer', 'failed')).toEqual(['open', 'start'])
  })

  test('a running workspace someone asked to stop shows no Stop', () => {
    expect(actions('owner', 'running', 'stopped')).toEqual(['open', 'settings', 'delete'])
  })

  test('a stopped or failed workspace someone asked to start shows Stop, no second Start', () => {
    expect(actions('owner', 'stopped', 'running')).toEqual(['open', 'stop', 'settings', 'delete'])
    expect(actions('manage', 'failed', 'running')).toEqual(['stop', 'settings', 'delete'])
  })

  test('being deleted or deleted: nothing, for everyone', () => {
    for (const access of WORKSPACE_ACCESS_LEVELS) {
      expect(actions(access, 'deleting', 'deleted')).toEqual([])
      expect(actions(access, 'deleted', 'deleted')).toEqual([])
      expect(actions(access, 'running', 'deleted')).toEqual([])
    }
  })

  test('every access level and state gives a known, ordered subset', () => {
    const order = ['open', 'start', 'stop', 'settings', 'delete']
    for (const access of WORKSPACE_ACCESS_LEVELS) {
      for (const state of WORKSPACE_STATES) {
        const got = actions(access, state)
        expect(got).toEqual([...got].sort((a, b) => order.indexOf(a) - order.indexOf(b)))
        if (access === 'viewer') expect(got).not.toContain('stop')
        if (access === 'viewer' || access === 'editor') expect(got).not.toContain('delete')
        if (access === 'manage') expect(got).not.toContain('open')
      }
    }
  })

  test('an access level this build does not know gets nothing', () => {
    expect(workspaceActions({ myAccess: 'auditor' as WorkspaceAccessLevel, state: 'running', desiredState: 'running' })).toEqual([])
  })
})

describe('organisation roles', () => {
  const cases: Array<[OrgRole, boolean, boolean]> = [
    ['owner', true, true],
    ['admin', true, true],
    ['editor', true, false],
    ['viewer', false, false],
  ]
  for (const [role, create, install] of cases) {
    test(`${role}: create ${create}, install ${install}`, () => {
      expect(canCreateWorkspace({ role })).toBe(create)
      expect(canInstallApp({ role })).toBe(install)
    })
  }
})

describe('groupWorkspaces', () => {
  test('yours, shared with you (editor and viewer) and others (manage), each newest activity first', () => {
    const old = workspace({ name: 'old', myAccess: 'owner', lastActiveAt: '2026-11-01T00:00:00.000Z' })
    const recent = workspace({ name: 'recent', myAccess: 'owner', lastActiveAt: '2026-11-30T00:00:00.000Z' })
    const never = workspace({ name: 'never', myAccess: 'owner', lastActiveAt: null, createdAt: '2026-11-15T00:00:00.000Z' })
    const edited = workspace({ name: 'edited', myAccess: 'editor' })
    const viewed = workspace({ name: 'viewed', myAccess: 'viewer', lastActiveAt: '2026-11-29T00:00:00.000Z' })
    const managed = workspace({ name: 'managed', myAccess: 'manage' })
    const groups = groupWorkspaces([old, edited, managed, recent, viewed, never])
    expect(groups.yours.map(w => w.name)).toEqual(['recent', 'never', 'old'])
    expect(groups.shared.map(w => w.name)).toEqual(['edited', 'viewed'])
    expect(groups.other.map(w => w.name)).toEqual(['managed'])
  })

  test('the same activity time sorts by name, then id, so the order never jumps between reads', () => {
    const at = '2026-11-30T00:00:00.000Z'
    const b = workspace({ name: 'b', lastActiveAt: at, id: '00000000-0000-4000-8000-000000000002' })
    const a2 = workspace({ name: 'a', lastActiveAt: at, id: '00000000-0000-4000-8000-000000000003' })
    const a1 = workspace({ name: 'a', lastActiveAt: at, id: '00000000-0000-4000-8000-000000000001' })
    expect(groupWorkspaces([b, a2, a1]).yours.map(w => w.id)).toEqual([a1.id, a2.id, b.id])
    expect(groupWorkspaces([a1, b, a2]).yours.map(w => w.id)).toEqual([a1.id, a2.id, b.id])
  })

  test('does not change the list it is given', () => {
    const items = [workspace({ name: 'z', lastActiveAt: '2026-01-01T00:00:00.000Z' }), workspace({ name: 'a' })]
    const before = items.map(w => w.id)
    groupWorkspaces(items)
    expect(items.map(w => w.id)).toEqual(before)
  })

  test('activityTime falls back to createdAt, and an unreadable time sorts last', () => {
    expect(activityTime({ lastActiveAt: null, createdAt: '2026-11-30T00:00:00.000Z' })).toBe(Date.parse('2026-11-30T00:00:00.000Z'))
    expect(activityTime({ lastActiveAt: 'not a time', createdAt: '2026-11-30T00:00:00.000Z' })).toBe(0)
  })
})

describe('paths', () => {
  test('organisation pages under /o/<slug>, with the parts encoded', () => {
    expect(agentsPath('acme-dev')).toBe('/o/acme-dev/agents')
    expect(newWorkspacePath('acme-dev')).toBe('/o/acme-dev/agents/new')
    expect(usagePath('acme-dev')).toBe('/o/acme-dev/settings/usage')
    expect(workspacePath('acme-dev', '00000000-0000-4000-8000-000000000001')).toBe('/o/acme-dev/agents/w/00000000-0000-4000-8000-000000000001')
    expect(agentsPath('a/b?c')).toBe('/o/a%2Fb%3Fc/agents')
  })
})

describe('the "workspace deleted" notice (WEB-05)', () => {
  test('the workspace page sends the person to the Agents home with the notice', () => {
    expect(agentsGonePath('acme-dev')).toBe(`/o/acme-dev/agents?notice=${WORKSPACE_GONE_NOTICE}`)
  })

  test('taken once: the query leaves the address (other parts kept), so a reload does not say it again', () => {
    const replaced: string[] = []
    const href = 'https://app.example.test/o/acme-dev/agents?x=1&notice=workspace_gone#top'
    expect(takeGoneNotice({ search: '?x=1&notice=workspace_gone', href }, h => replaced.push(h))).toBe(true)
    expect(replaced).toEqual(['https://app.example.test/o/acme-dev/agents?x=1#top'])
  })

  test('no notice, another notice, or no window: nothing taken, the address untouched', () => {
    const replaced: string[] = []
    const keep = (h: string) => replaced.push(h)
    expect(takeGoneNotice({ search: '', href: 'https://app.example.test/o/acme-dev/agents' }, keep)).toBe(false)
    expect(takeGoneNotice({ search: '?notice=other', href: 'https://app.example.test/o/acme-dev/agents?notice=other' }, keep)).toBe(false)
    expect(takeGoneNotice(undefined, keep)).toBe(false)
    expect(replaced).toEqual([])
  })
})

describe('deleteConfirmed', () => {
  test('only the exact name: case and spaces count', () => {
    expect(deleteConfirmed('hello-world', 'hello-world')).toBe(true)
    expect(deleteConfirmed('Hello-world', 'hello-world')).toBe(false)
    expect(deleteConfirmed('hello-world ', 'hello-world')).toBe(false)
    expect(deleteConfirmed(' hello-world', 'hello-world')).toBe(false)
    expect(deleteConfirmed('', 'hello-world')).toBe(false)
    expect(deleteConfirmed('My  Workspace', 'My  Workspace')).toBe(true)
    expect(deleteConfirmed('My Workspace', 'My  Workspace')).toBe(false)
    expect(deleteConfirmed('Équipe 東京', 'Équipe 東京')).toBe(true)
  })
})

describe('mayInWorkspace (CTL-3)', () => {
  test('whoever works there does all of it when no right is named; an own role allows only what it names', () => {
    expect(mayInWorkspace({ myAccess: 'owner' }, 'cowork.settings')).toBe(true)
    expect(mayInWorkspace({ myAccess: 'editor' }, 'cowork.merge')).toBe(true)
    expect(mayInWorkspace({ myAccess: 'editor', myRights: ['cowork.approve'] }, 'cowork.approve')).toBe(true)
    expect(mayInWorkspace({ myAccess: 'editor', myRights: ['cowork.approve'] }, 'cowork.merge')).toBe(false)
    expect(mayInWorkspace({ myAccess: 'owner', myRights: [] }, 'cowork.files.change')).toBe(false)
  })

  test('whoever only looks, or only manages it, does nothing in it, whatever rights are named', () => {
    expect(mayInWorkspace({ myAccess: 'viewer', myRights: ['cowork.merge'] }, 'cowork.merge')).toBe(false)
    expect(mayInWorkspace({ myAccess: 'manage' }, 'cowork.merge')).toBe(false)
    expect(mayInWorkspace(null, 'cowork.merge')).toBe(false)
    expect(mayInWorkspace(undefined, 'cowork.merge')).toBe(false)
  })
})

/**
 * WEB-07 step 4: the Workspaces page's rules. "Who can open it" and Secrets only for the workspace's owner; Transfer only for an
 * organisation owner or admin once the owner left; Stop and Delete for the owner and for `manage`, never for editors
 * and viewers; specs agent workspaces have no access list; an organisation viewer is offered Viewer only; PLT-07's
 * refusals are worded by their reason.
 */
import { describe, expect, test } from 'bun:test'
import { ORG_ROLES, PlatformApiError, WORKSPACE_STATES, type Member, type Workspace, type WorkspaceAccessEntry } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { accessRoleOptions, addableMembers, addedByName, canSeeSpecsAgentWorkspaces, memberLabel, sortAccess, transferCandidates, workspaceControls, workspacesProblem, workspaceTitle } from '../pages/workspaces-model'

const words = en as Record<string, string>
const AT = '2026-12-01T09:00:00.000Z'
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function ws(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: id(100),
    name: 'hello-world',
    kind: 'interactive',
    state: 'running',
    stateReason: null,
    desiredState: 'running',
    stateChangedAt: AT,
    resourceClass: 'small',
    idleStopMinutes: 30,
    timeZone: 'UTC',
    owner: { userId: id(1), displayName: 'Olivia Owner', left: false },
    repositories: [],
    lastActiveAt: null,
    createdAt: AT,
    myAccess: 'owner',
    ...overrides,
  }
}

function member(n: number, role: Member['role'], displayName: string, email?: string): Member {
  return { userId: id(n), displayName, role, joinedAt: AT, ...(email ? { email } : {}) } as Member
}

function entry(n: number, role: WorkspaceAccessEntry['role'], displayName: string | null = null, addedBy: string | null = id(1)): WorkspaceAccessEntry {
  return { userId: id(n), displayName, role, addedBy, createdAt: AT }
}

function apiError(status: number, code: string, details?: unknown) {
  return new PlatformApiError({ status, code: code as never, message: `${code} (test)`, requestId: 'req_test_1', details })
}

describe('row controls', () => {
  test("the owner: Who can open it and Secrets, Stop while it runs, Delete", () => {
    expect(workspaceControls(ws())).toEqual(['access', 'secrets', 'settings', 'stop', 'delete'])
    expect(workspaceControls(ws({ state: 'stopped', desiredState: 'stopped' }))).toEqual(['access', 'secrets', 'settings', 'delete'])
  })

  test('an organisation owner or admin who was not added (manage): Stop and Delete; Transfer once the owner left', () => {
    expect(workspaceControls(ws({ myAccess: 'manage' }))).toEqual(['settings', 'stop', 'delete'])
    expect(workspaceControls(ws({ myAccess: 'manage', state: 'stopped', desiredState: 'stopped', owner: { userId: id(9), displayName: 'Gone', left: true } }))).toEqual(['transfer', 'settings', 'delete'])
  })

  test('editors and viewers of a workspace get nothing here (they open it from the Agents home)', () => {
    expect(workspaceControls(ws({ myAccess: 'editor' }))).toEqual([])
    expect(workspaceControls(ws({ myAccess: 'viewer' }))).toEqual([])
  })

  test('an organisation owner or admin who was added as an editor or viewer keeps what they had before', () => {
    for (const myAccess of ['editor', 'viewer'] as const) {
      expect(workspaceControls(ws({ myAccess }), { role: 'admin' })).toEqual(['settings', 'stop', 'delete'])
      expect(workspaceControls(ws({ myAccess, owner: { userId: id(9), displayName: null, left: true } }), { role: 'owner' })).toEqual(['transfer', 'settings', 'stop', 'delete'])
      expect(workspaceControls(ws({ myAccess }), { role: 'editor' })).toEqual([])
    }
  })

  test.each(['specs_agent', 'studio_agent', 'review_agent'] as const)('workspaces of agents (%s): Stop and Delete only, never an access list, secrets or Transfer', kind => {
    const agent = ws({ kind, myAccess: 'manage', owner: { userId: id(9), displayName: null, left: true } })
    expect(workspaceControls(agent)).toEqual(['settings', 'stop', 'delete'])
    expect(workspaceControls({ ...agent, myAccess: 'owner' })).toEqual(['settings', 'stop', 'delete'])
  })

  test('Code index for anyone who sees a workspace with a repository (SAG-07), never for one being deleted', () => {
    const repositories = [{ id: id(50), fullName: 'acme/app', removed: false }] as Workspace['repositories']
    expect(workspaceControls(ws({ repositories }))).toEqual(['access', 'secrets', 'codeIndex', 'settings', 'stop', 'delete'])
    expect(workspaceControls(ws({ repositories, myAccess: 'manage' }))).toEqual(['codeIndex', 'settings', 'stop', 'delete'])
    expect(workspaceControls(ws({ repositories, myAccess: 'editor' }))).toEqual(['codeIndex'])
    expect(workspaceControls(ws({ repositories, myAccess: 'viewer' }))).toEqual(['codeIndex'])
    expect(workspaceControls(ws({ repositories, kind: 'specs_agent', myAccess: 'manage' }))).toEqual(['codeIndex', 'settings', 'stop', 'delete'])
    expect(workspaceControls(ws({ repositories: [{ ...repositories[0]!, removed: true }], myAccess: 'viewer' }))).toEqual([])
    expect(workspaceControls(ws({ repositories, myAccess: 'viewer', desiredState: 'deleted' }))).toEqual([])
    expect(workspaceControls(ws({ repositories, myAccess: null as never }))).toEqual([])
  })

  test('a workspace being deleted offers nothing, in every state', () => {
    for (const state of WORKSPACE_STATES) {
      expect(workspaceControls(ws({ state, desiredState: 'deleted' }))).toEqual([])
    }
    expect(workspaceControls(ws({ state: 'deleting' }))).toEqual([])
  })

  test('only organisation owners and admins see the specs agent filter', () => {
    expect(ORG_ROLES.filter(role => canSeeSpecsAgentWorkspaces({ role }))).toEqual(['owner', 'admin'])
  })
})

describe('the access list', () => {
  const members = [member(1, 'owner', 'Olivia Owner', 'owner@acme.test'), member(2, 'editor', 'Eddie Editor'), member(3, 'viewer', 'Victor Viewer'), member(4, 'admin', '', 'admin@acme.test')]

  test('an organisation viewer is offered Viewer only; others Editor and Viewer', () => {
    expect(accessRoleOptions({ role: 'viewer' })).toEqual(['viewer'])
    for (const role of ['owner', 'admin', 'editor'] as const) expect(accessRoleOptions({ role })).toEqual(['editor', 'viewer'])
    // CTL-3: a Viewer whose own roles let them work in a workspace
    expect(accessRoleOptions({ role: 'viewer', worksIn: ['cowork'] })).toEqual(['editor', 'viewer'])
    expect(accessRoleOptions({ role: 'viewer', worksIn: ['specs'] })).toEqual(['viewer'])
    expect(accessRoleOptions(undefined)).toEqual(['editor', 'viewer'])
  })

  test('people to add: members not on the list yet (ids without case), by name', () => {
    const listed = [entry(1, 'owner'), { userId: id(2).toUpperCase() }]
    expect(addableMembers(members, listed).map(m => m.userId)).toEqual([id(4), id(3)])
  })

  test('names: display name, else email, else id; who added someone, when known', () => {
    expect(memberLabel(members[3]!)).toBe('admin@acme.test')
    expect(memberLabel({ userId: id(7), displayName: null, email: undefined } as never)).toBe(id(7))
    // What the page shows an editor, who reads no email: words, not the id
    expect(memberLabel({ userId: id(7), displayName: null, email: undefined } as never, 'Unnamed member')).toBe('Unnamed member')
    expect(memberLabel(members[3]!, 'Unnamed member')).toBe('admin@acme.test')
    expect(addedByName(id(1), members)).toBe('Olivia Owner')
    expect(addedByName(id(99), members)).toBeNull()
    expect(addedByName(null, members)).toBeNull()
  })

  test('the owner first, then editors, then viewers', () => {
    const sorted = sortAccess([entry(3, 'viewer', 'Victor'), entry(2, 'editor', 'Eddie'), entry(1, 'owner', 'Olivia'), entry(5, 'editor', 'Adam')])
    expect(sorted.map(e => e.displayName)).toEqual(['Olivia', 'Adam', 'Eddie', 'Victor'])
  })

  test('transfer goes to an owner, admin or editor other than the former owner', () => {
    expect(transferCandidates(members, id(1)).map(m => m.userId)).toEqual([id(4), id(2)])
  })
})

describe('refusals', () => {
  test("PLT-07's reasons have their words", () => {
    const cases: Array<[unknown, string]> = [
      [apiError(403, 'forbidden', { reason: 'org_viewer' }), 'web.settings.workspaces.orgViewerOnly'],
      [apiError(409, 'conflict', { reason: 'owner' }), 'web.settings.workspaces.ownerFixed'],
      [apiError(409, 'conflict', { reason: 'access_list_full', max: 1000 }), 'web.settings.workspaces.accessListFull'],
      [apiError(409, 'conflict', { reason: 'own_rows', table: 'erp.invoices' }), 'web.settings.workspaces.ownRows'],
      [apiError(409, 'conflict', { reason: 'owner_is_member' }), 'web.settings.workspaces.ownerIsMember'],
      [apiError(409, 'conflict', { reason: 'workspace_deleted' }), 'web.settings.workspaces.beingDeleted'],
      [apiError(409, 'conflict', { reason: 'specs_agent' }), 'web.settings.workspaces.specsAgentNoAccess'],
      [apiError(409, 'conflict', { reason: 'studio_agent' }), 'web.settings.workspaces.studioAgentNoAccess'],
      [apiError(409, 'conflict', { reason: 'review_agent' }), 'web.settings.workspaces.reviewAgentNoAccess'],
    ]
    for (const [error, key] of cases) {
      expect(workspacesProblem(error).key).toBe(key)
      expect(words[key], key).toBeString()
    }
    expect(workspacesProblem(apiError(409, 'conflict', { reason: 'access_list_full', max: 1000 })).values).toEqual({ max: 1000 })
  })

  test('a lost right, a person or workspace that is gone, anything else', () => {
    expect(workspacesProblem(apiError(403, 'forbidden', { reason: 'not_workspace_owner' }))).toMatchObject({ key: 'web.settings.notAllowed', notAllowed: true })
    expect(workspacesProblem(apiError(404, 'not_found'))).toMatchObject({ key: 'web.settings.gone', gone: true })
    expect(workspacesProblem(apiError(500, 'internal')).values).toEqual({ requestId: 'req_test_1' })
  })
})

test("an agent's workspace is told by its project: they all have the same name", () => {
  expect(workspaceTitle({ name: 'Project agent', project: { id: 'p', key: 'SHOP', name: 'The shop' } })).toBe('Project agent (SHOP, The shop)')
  expect(workspaceTitle({ name: 'Project agent', project: null })).toBe('Project agent')
  expect(workspaceTitle({ name: 'Night bench' })).toBe('Night bench')
})

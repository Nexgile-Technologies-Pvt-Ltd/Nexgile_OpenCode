/**
 * SPC-16 "Role-aware UI": what each organisation and project role sees. The pages mirror `allowed` (SPC-01's answer,
 * here the matrix of docs/specs/roles.md) and PLT-04's `ROLE_ACTIONS`; the server still decides every request.
 */
import { describe, expect, test } from 'bun:test'
import { SPECS_ROLES, type OrgRole, type SpecsRole } from '@nexgile/platform-client'
import { RoleHelp } from '../components/RoleSelect'
import { ProjectFrame } from '../components/ProjectFrame'
import { contentWords, SpecsHomeView } from '../pages/SpecsHomePage'
import { SpecList } from '../pages/SpecsSection'
import { SETTINGS_TABS } from '../paths'
import { addableRoles, canCreateProject, canInviteToOrg, memberControls, onlyViews, orgRoleNote, projectAllows, settingsOpenedBy, visibleSettingsTabs } from '../permissions'
import { ALLOWED, en, listItem, project, ready, render, spec, textOf } from './fixtures'
import { SETTINGS_TABS_BY_ROLE } from './settings-tabs'

const ORG_ROLES: OrgRole[] = ['owner', 'admin', 'editor', 'viewer']
const rights = (role: SpecsRole) => ({ myRole: role, allowed: ALLOWED[role] })

describe('organisation roles', () => {
  test('New project for owners, admins and editors, never the view-only role', () => {
    expect(ORG_ROLES.map(canCreateProject)).toEqual([true, true, true, false])
  })

  test('"Invite someone" for owners and admins only', () => {
    expect(ORG_ROLES.map(canInviteToOrg)).toEqual([true, true, false, false])
  })

  test('the members table labels the roles the organisation shapes', () => {
    expect(ORG_ROLES.map(orgRoleNote)).toEqual(['orgOwner', 'orgAdmin', null, 'orgViewer'])
    expect(orgRoleNote(undefined)).toBeNull()
    // Added as Admin with the view-only role in the organisation: the page says that they only look
    expect(ORG_ROLES.map(r => onlyViews(r, 'admin'))).toEqual([false, false, false, true])
    expect(onlyViews('viewer', 'viewer')).toBe(false)
  })
})

describe('project roles', () => {
  test('the matrix read from roles.md matches SPC-01 for the actions the pages use', () => {
    expect(SPECS_ROLES.filter(r => projectAllows(rights(r), 'spec.create'))).toEqual(['owner', 'admin', 'editor'])
    expect(SPECS_ROLES.filter(r => projectAllows(rights(r), 'members.manage'))).toEqual(['owner', 'admin'])
    expect(SPECS_ROLES.filter(r => projectAllows(rights(r), 'repositories.manage'))).toEqual(['owner', 'admin'])
    expect(SPECS_ROLES.filter(r => projectAllows(rights(r), 'project.manage'))).toEqual(['owner', 'admin'])
    expect(SPECS_ROLES.filter(r => projectAllows(rights(r), 'project.view'))).toEqual([...SPECS_ROLES])
  })

  test('settings tabs: an Editor, Commenter or Viewer sees Members, Repositories (RPO-12; an Editor says who an owner is), Drift checks, Templates, Approvals (SGN-1), Statuses, Terms (DSI-4; an Editor changes them), Security contacts (IMP-10; read-only) and Standards (DSI-2); Feedback form from Editor up; Guests (SGN-2.2), Design categories (DOC-3) and Test accounts (#793) for an Owner or Admin', () => {
    expect(Object.fromEntries(SPECS_ROLES.map(r => [r, visibleSettingsTabs(rights(r))]))).toEqual(SETTINGS_TABS_BY_ROLE)
  })

  test('the address of a tab that is not theirs: whose role opens it, for a member of the project only', () => {
    const closedTo = (role: SpecsRole, more: object = {}): Record<string, string> => Object.fromEntries(SETTINGS_TABS.flatMap((tab): [string, string][] => {
      const by = visibleSettingsTabs({ ...rights(role), ...more }).includes(tab) ? null : settingsOpenedBy({ ...rights(role), ...more }, tab)
      return by ? [[tab, by]] : []
    }))
    const MANAGED = { general: 'managers', parts: 'managers', guests: 'managers', 'pull-requests': 'managers', 'design-categories': 'managers', 'test-accounts': 'managers', programmes: 'managers' }
    expect(closedTo('owner')).toEqual({})
    expect(closedTo('admin')).toEqual({})
    expect(closedTo('editor')).toEqual(MANAGED)
    expect(closedTo('viewer')).toEqual({ ...MANAGED, 'feedback-form': 'editors' })
    // a programme has no parts and is in no other programme
    const { parts: _parts, programmes: _programmes, ...ofProgramme } = MANAGED
    expect(closedTo('editor', { kind: 'programme' })).toEqual(ofProgramme)
    // who works on a part of the project, and a guest of the organisation, are not told what else there is
    expect(closedTo('viewer', { guest: true })).toEqual({})
    expect(closedTo('editor', { areas: [] })).toEqual({})
  })

  test('member rows: role controls with members.manage; only an owner touches the owner role', () => {
    expect(memberControls(rights('owner'), { role: 'owner' })).toEqual({ roleOptions: [...SPECS_ROLES], canRemove: true })
    expect(memberControls(rights('owner'), { role: 'viewer' }).roleOptions).toContain('owner')
    expect(memberControls(rights('admin'), { role: 'owner' })).toEqual({ roleOptions: [], canRemove: false })
    expect(memberControls(rights('admin'), { role: 'editor' })).toEqual({ roleOptions: ['admin', 'editor', 'commenter', 'viewer'], canRemove: true })
    for (const role of ['editor', 'commenter', 'viewer'] as const) {
      for (const target of SPECS_ROLES) expect(memberControls(rights(role), { role: target })).toEqual({ roleOptions: [], canRemove: false })
    }
  })

  test('Add member offers the roles the person may give', () => {
    expect(addableRoles(rights('owner'))).toEqual([...SPECS_ROLES])
    expect(addableRoles(rights('admin'))).toEqual(['admin', 'editor', 'commenter', 'viewer'])
    expect(addableRoles(rights('commenter'))).toEqual([])
  })
})

describe('what the pages show', () => {
  const now = Date.parse('2026-12-01T12:00:00.000Z')

  test('Specs home: New project only for people allowed to create; an empty list says what to do', () => {
    const empty = ready([] as ReturnType<typeof listItem>[])
    const creator = render(<SpecsHomeView orgSlug="acme-dev" orgName="Acme Dev" mayCreate snapshot={empty} now={now} onRetry={() => {}} />)
    expect(creator).toContain('data-new-project')
    expect(textOf(creator)).toContain(en('specs.project.home.emptyCreate'))
    const viewer = render(<SpecsHomeView orgSlug="acme-dev" orgName="Acme Dev" mayCreate={false} snapshot={empty} now={now} onRetry={() => {}} />)
    expect(viewer).not.toContain('data-new-project')
    expect(textOf(viewer)).toContain('Ask an organisation admin to create a project')
  })

  test('Specs home rows: name, key, specs count, my role, last activity; newest activity first', () => {
    const items = [
      listItem({ key: 'OLD', name: 'Old one', specsCount: 1, myRole: 'viewer', lastActivityAt: '2026-11-01T00:00:00.000Z' }),
      listItem({ key: 'NC', name: 'Nexgile Checkout', specsCount: 12, myRole: 'owner', lastActivityAt: '2026-12-01T11:00:00.000Z' }),
    ]
    const html = render(<SpecsHomeView orgSlug="acme-dev" orgName="Acme Dev" mayCreate snapshot={ready(items)} now={now} onRetry={() => {}} />)
    expect(html.indexOf('data-project-row="NC"')).toBeLessThan(html.indexOf('data-project-row="OLD"'))
    expect(textOf(html)).toContain('12 specs')
    // a project that was read from its code has features and no spec
    expect(['0 specs', '1 feature', '4 features and 1 spec']).toEqual([[0, 0], [1, 0], [4, 1]].map(([featuresCount, specsCount]) => contentWords({ featuresCount: featuresCount!, specsCount: specsCount! }, en, 'en')))
    expect(textOf(html)).toContain('1 spec')
    expect(html).toContain('href="/o/acme-dev/specs/NC"')
    expect(html).toContain('data-projects-list="" data-ready=""')
  })

  test('the project home: New spec only with spec.create', () => {
    for (const role of SPECS_ROLES) {
      const html = render(<SpecList orgSlug="acme-dev" projectKey="NEX" snapshot={ready([spec()])} now={now} mayCreate={projectAllows(rights(role), 'spec.create')} onNewSpec={() => {}} onRetry={() => {}} />)
      expect({ role, button: html.includes('data-new-spec') }).toEqual({ role, button: ['owner', 'admin', 'editor'].includes(role) })
    }
  })

  test('the spec list: title, type, flow, the phase in words, and data-ready once complete', () => {
    const html = render(<SpecList orgSlug="acme-dev" projectKey="NEX" snapshot={ready([spec()])} now={now} mayCreate onNewSpec={() => {}} onRetry={() => {}} />)
    const text = textOf(html)
    expect(text).toContain('Dark mode toggle')
    expect(text).toContain('Feature')
    expect(text).toContain('Requirements-First')
    expect(text).toContain('Waiting for requirements.md approval')
    expect(html).toContain('href="/o/acme-dev/specs/NEX/s/dark-mode-toggle"')
    expect(html).toContain('data-spec-list="" data-ready=""')
    const partial = render(<SpecList orgSlug="acme-dev" projectKey="NEX" snapshot={ready([spec()], { complete: false })} now={now} mayCreate onNewSpec={() => {}} onRetry={() => {}} />)
    expect(partial).not.toContain('data-ready')
  })

  test('the empty spec list says whether the person can create one', () => {
    const creator = textOf(render(<SpecList orgSlug="acme-dev" projectKey="NEX" snapshot={ready([])} now={now} mayCreate onNewSpec={() => {}} onRetry={() => {}} />))
    expect(creator).toContain(en('specs.project.specs.emptyTitle'))
    expect(creator).toContain(en('specs.project.specs.emptyCreate'))
    const reader = textOf(render(<SpecList orgSlug="acme-dev" projectKey="NEX" snapshot={ready([])} now={now} mayCreate={false} onNewSpec={() => {}} onRetry={() => {}} />))
    expect(reader).toContain(en('specs.project.specs.emptyReadOnly'))
  })

  test('an error shows the API sentence with Retry', () => {
    const failed = { status: 'error' as const, items: [], complete: false, error: { status: 503, code: 'unavailable' }, truncated: false }
    const html = render(<SpecList orgSlug="acme-dev" projectKey="NEX" snapshot={failed} now={now} mayCreate onNewSpec={() => {}} onRetry={() => {}} />)
    expect(textOf(html)).toContain(en('specs.project.errors.unavailable'))
    expect(textOf(html)).toContain('Retry')
  })

  test("the project's Settings tab opens the first tab the person may see", () => {
    expect(render(<ProjectFrame orgSlug="acme-dev" project={project({ myRole: 'owner' })} current="specs"><p /></ProjectFrame>)).toContain('href="/o/acme-dev/specs/NEX/settings/general"')
    expect(render(<ProjectFrame orgSlug="acme-dev" project={project({ myRole: 'commenter' })} current="specs"><p /></ProjectFrame>)).toContain('href="/o/acme-dev/specs/NEX/settings/members"')
  })

  test('About roles lists each role in plain words, and the organisation rule', () => {
    const text = textOf(render(<RoleHelp />))
    for (const role of SPECS_ROLES) expect(text).toContain(en(`specs.members.help.${role}`))
    expect(text).toContain(en('specs.members.help.organisation'))
    expect(text).toContain('A project always keeps at least one owner.')
  })
})

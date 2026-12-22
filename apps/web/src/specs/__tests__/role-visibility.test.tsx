/**
 * SPC-16 "Role-aware UI": what each organisation and project role sees. The pages mirror `allowed` (SPC-01's answer,
 * here the matrix of docs/specs/roles.md) and PLT-04's `ROLE_ACTIONS`; the server still decides every request.
 */
import { describe, expect, test } from 'bun:test'
import { SPECS_ROLES, type OrgRole, type SpecsRole } from '@nexgile/platform-client'
import { RoleHelp } from '../components/RoleSelect'
import { ProjectFrame } from '../components/ProjectFrame'
import { SpecsHomeView } from '../pages/SpecsHomePage'
import { SpecList } from '../pages/ProjectHomePage'
import { addableRoles, canCreateProject, canInviteToOrg, memberControls, orgRoleNote, projectAllows, visibleSettingsTabs } from '../permissions'
import { ALLOWED, en, listItem, project, ready, render, spec, textOf } from './fixtures'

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

  test('settings tabs: an Editor, Commenter or Viewer sees Members, Drift checks, Templates, Approvals (SGN-1), Statuses, Terms (DSI-4; an Editor changes them), Security contacts (IMP-10; read-only) and Standards (DSI-2); Feedback form from Editor up; Design categories (DOC-3) and Test accounts (#793) for an Owner or Admin', () => {
    expect(Object.fromEntries(SPECS_ROLES.map(r => [r, visibleSettingsTabs(rights(r))]))).toEqual({
      owner: ['general', 'members', 'repositories', 'pull-requests', 'drift-checks', 'feedback-form', 'templates', 'terms', 'approvals', 'statuses', 'design-categories', 'test-accounts', 'security-contacts', 'standards'],
      admin: ['general', 'members', 'repositories', 'pull-requests', 'drift-checks', 'feedback-form', 'templates', 'terms', 'approvals', 'statuses', 'design-categories', 'test-accounts', 'security-contacts', 'standards'],
      editor: ['members', 'drift-checks', 'feedback-form', 'templates', 'terms', 'approvals', 'statuses', 'security-contacts', 'standards'],
      commenter: ['members', 'drift-checks', 'templates', 'terms', 'approvals', 'statuses', 'security-contacts', 'standards'],
      viewer: ['members', 'drift-checks', 'templates', 'terms', 'approvals', 'statuses', 'security-contacts', 'standards'],
    })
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

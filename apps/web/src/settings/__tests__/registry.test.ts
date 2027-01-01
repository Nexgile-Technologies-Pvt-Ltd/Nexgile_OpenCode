/**
 * WEB-07 step 1: the settings registry. Pages per role come from each page's declared PLT-04 action (`ROLE_ACTIONS`)
 * or, without one, is for every member; the navigation order comes from `order` or the plan's table; a page registered
 * twice, an id that is no URL segment and an unknown role are refused. The web app's own registrations
 * (`pages/index.ts`) are checked per role as the acceptance criteria list them.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { ORG_ROLES, PERSONAL_SPACE_BLOCKED_ACTIONS, ROLE_ACTIONS, type OrgRole } from '@nexgile/platform-client'
import { DEFAULT_PAGE_ORDER, KNOWN_PAGE_ORDER, notAllowedKey, OrgSettingsRegistry, pageAllowed, pageOrder, PENDING_PAGES, SETTINGS_GROUPS, settingsGroups, settingsPath, type OrgSettingsPageDef } from '../registry'
import { orgSettingsRegistry } from '../pages'
import { pageIcons } from '../OrgSettingsPage'

const load = async () => ({ default: () => null })
const page = (id: string, extra: Partial<OrgSettingsPageDef> = {}): OrgSettingsPageDef => ({ id, titleKey: `web.settings.${id}.title`, load, ...extra })
const ids = (pages: OrgSettingsPageDef[]) => pages.map(p => p.id)

describe('pages per role', () => {
  test('a page with an action follows ROLE_ACTIONS, and an own role of the organisation opens the pages of its rights', () => {
    const secrets = page('secrets', { action: 'secret.org.manage' })
    for (const role of ORG_ROLES) expect(pageAllowed(secrets, { role })).toBe(ROLE_ACTIONS[role].includes('secret.org.manage'))
    expect(ORG_ROLES.filter(role => pageAllowed(secrets, { role }))).toEqual(['owner', 'admin'])
    expect(ORG_ROLES.filter(role => pageAllowed(page('billing', { action: 'billing.manage' }), { role }))).toEqual(['owner'])
    // CTL-3: "manages secrets, sees no cost"
    const keeper = { role: 'viewer', rights: ['secrets.manage', 'secrets.names'] } as const
    expect([pageAllowed(secrets, keeper), pageAllowed(page('usage', { action: 'usage.read' }), keeper), pageAllowed(page('members'), keeper)]).toEqual([true, false, true])
    // what stays with the Owner is in no own role, whatever a row says
    expect(pageAllowed(page('billing', { action: 'billing.manage' }), { role: 'admin', rights: ['billing.manage'] })).toBe(false)
  })

  test('an action no role has hides the page from everyone', () => {
    expect(ORG_ROLES.filter(role => pageAllowed(page('x', { action: 'no.such.action' }), { role }))).toEqual([])
  })

  test('without an action, every member sees it', () => {
    expect(ORG_ROLES.filter(role => pageAllowed(page('a'), { role }))).toEqual([...ORG_ROLES])
  })

  test('a personal space has no page about other people (ADR 0014): a teamOnly page, or one whose action it refuses to everyone', () => {
    expect(pageAllowed(page('members', { teamOnly: true }), { role: 'owner' })).toBe(true)
    expect(pageAllowed(page('members', { teamOnly: true }), { role: 'owner' }, true)).toBe(false)
    for (const action of PERSONAL_SPACE_BLOCKED_ACTIONS) {
      expect([action, pageAllowed(page('x', { action }), { role: 'owner' })]).toEqual([action, true])
      expect([action, pageAllowed(page('x', { action }), { role: 'owner' }, true)]).toEqual([action, false])
    }
    // Everything else follows the role as in an organisation
    expect(pageAllowed(page('secrets', { action: 'secret.org.manage' }), { role: 'owner' }, true)).toBe(true)
    expect(pageAllowed(page('general'), { role: 'owner' }, true)).toBe(true)
  })
})

describe('order', () => {
  test('the plan\'s table for known ids, an explicit order first, 1000 for the rest', () => {
    expect(pageOrder(page('members'))).toBe(20)
    expect(pageOrder(page('secrets'))).toBe(45)
    expect(pageOrder(page('members', { order: 5 }))).toBe(5)
    expect(pageOrder(page('specs-templates'))).toBe(DEFAULT_PAGE_ORDER)
    expect(Object.values(KNOWN_PAGE_ORDER)).toEqual([...Object.values(KNOWN_PAGE_ORDER)].sort((a, b) => a - b))
  })

  test('pages list in order, equal orders by id, registered in any order', () => {
    const registry = new OrgSettingsRegistry()
    for (const def of [page('git'), page('zeta', { order: 200 }), page('general'), page('alpha', { order: 200 }), page('members'), page('secrets', { action: 'secret.org.manage' })]) registry.register(def)
    expect(ids(registry.all())).toEqual(['general', 'members', 'git', 'secrets', 'alpha', 'zeta'])
    expect(ids(registry.allowedPages({ role: 'editor' }))).toEqual(['general', 'members', 'git', 'alpha', 'zeta'])
  })
})

describe('registering', () => {
  test('a page registered twice fails, naming it', () => {
    const registry = new OrgSettingsRegistry()
    registry.register(page('members'))
    expect(() => registry.register(page('members', { titleKey: 'other' }))).toThrow('settings page "members" is registered twice')
    expect(registry.page('members')?.titleKey).toBe('web.settings.members.title')
  })

  test('an id that is no URL segment fails', () => {
    const registry = new OrgSettingsRegistry()
    for (const bad of ['', 'Members', 'a/b', '-x', 'x-', 'x'.repeat(41), 'a b', '../git']) expect(() => registry.register(page(bad))).toThrow('must be 1 to 40')
  })

  test('an unknown page is undefined', () => {
    expect(new OrgSettingsRegistry().page('nope')).toBeUndefined()
  })
})

describe("the web app's pages (pages/index.ts)", () => {
  test('owners see every page, admins all but Billing and Single sign-on, editors and viewers the read-only ones with AI, Usage, Activity, Knowledge, Automations, Chat programs and New parts of Studio (WEB-16, WEB-17, WEB-18, PLT-18, OPS-07, SAG-02, SAG-04, SRC-2, RDY-1, DOR-4)', () => {
    const owner = ['setup', 'general', 'languages', 'data', 'members', 'guests', 'groups', 'roles', 'sso', 'workspaces', 'environments', 'machines', 'databases', 'git', 'automatic-review', 'ai', 'automations', 'chat-programs', 'new-parts', 'mail-designs', 'knowledge', 'connections', 'unread-files', 'rule-sets', 'message-rules', 'plugins', 'sign-in-data', 'secrets', 'cloud-sign-in', 'network', 'previews', 'published-pages', 'shared-chats', 'own-computers', 'browser-sign-ins', 'ssh', 'api-tokens', 'audit', 'usage', 'benefit', 'billing', 'activity']
    expect(ids(orgSettingsRegistry.allowedPages({ role: 'owner' }))).toEqual(owner)
    expect(ids(orgSettingsRegistry.allowedPages({ role: 'admin' }))).toEqual(owner.filter(id => id !== 'billing' && id !== 'sso'))
    const readOnly = ['general', 'languages', 'members', 'workspaces', 'environments', 'git', 'automatic-review', 'ai', 'automations', 'chat-programs', 'new-parts', 'mail-designs', 'knowledge', 'usage', 'activity']
    // an editor may ask the databases that an administrator opened (WIS-4)
    expect(ids(orgSettingsRegistry.allowedPages({ role: 'editor' }))).toEqual(readOnly.flatMap(id => id === 'git' ? ['databases', id] : [id]))
    expect(ids(orgSettingsRegistry.allowedPages({ role: 'viewer' }))).toEqual(readOnly)
    // an auditor reads the audit log besides, whatever their role; a Studio approver has no page more here
    for (const role of ['editor', 'viewer'] as const) {
      expect(ids(orgSettingsRegistry.allowedPages({ role, auditor: true })).filter(id => !readOnly.includes(id) && id !== 'databases')).toEqual(['audit'])
      expect(ids(orgSettingsRegistry.allowedPages({ role, studioApprover: true }))).toEqual(ids(orgSettingsRegistry.allowedPages({ role })))
    }
    // ADR 0014: the owner of a personal space sees an owner's pages without Members, Guests (SGN-2.2), Single sign-on and Shared chats (SHW-4)
    expect(ids(orgSettingsRegistry.allowedPages({ role: 'owner' }, true))).toEqual(owner.filter(id => !['members', 'guests', 'groups', 'roles', 'sso', 'shared-chats'].includes(id)))
  })

  test('each page names its group, and nobody sees a group without a page', () => {
    for (const def of orgSettingsRegistry.all()) expect([def.id, def.group !== undefined]).toEqual([def.id, true])
    const groups = (role: OrgRole, personal = false) => settingsGroups(orgSettingsRegistry.allowedPages({ role }, personal))
    expect(groups('owner').map(group => group.id)).toEqual(Object.keys(SETTINGS_GROUPS) as (keyof typeof SETTINGS_GROUPS)[])
    expect(groups('viewer').map(group => group.id)).toEqual(['organisation', 'people', 'agents', 'documents', 'usage'])
    // nobody else is in a personal space
    expect(groups('owner', true).map(group => group.id)).not.toContain('people')
    // the picker of a phone has the same pages in the same order
    expect(groups('owner').flatMap(group => ids(group.pages))).toEqual(ids(orgSettingsRegistry.allowedPages({ role: 'owner' })))
    for (const group of groups('owner')) expect((en as Record<string, string>)[group.titleKey], group.id).toBeTruthy()
  })

  test('a page only owners may open sends nobody to an admin, who cannot open it either', () => {
    const said = (id: string) => (en as Record<string, string>)[notAllowedKey(orgSettingsRegistry.page(id)!)]
    for (const id of ['billing', 'sso']) {
      expect(said(id), id).toContain('only an owner can')
      expect(said(id), id).not.toContain('admin')
    }
    for (const id of ['secrets', 'audit', 'guests', 'groups', 'roles']) expect(said(id), id).toContain('Ask an owner or admin')
  })

  test('docs/cloud/organisation-settings.md: its table has a row for each page, in the order of the menu, and says who sees it', () => {
    const doc = readFileSync(join(import.meta.dir, '../../../../../docs/cloud/organisation-settings.md'), 'utf8').replace(/\r\n/g, '\n')
    const table = doc.slice(doc.indexOf('## What each role sees'), doc.indexOf('\n## General'))
    const rows = [...table.matchAll(/^\| (.+?) \|$/gm)].map(m => m[1]!.split(' | ')).filter(cells => cells[0] !== 'Page')
    const roles: OrgRole[] = ['owner', 'admin', 'editor', 'viewer']
    const forAuditors = (cell = '') => cell.startsWith('for an ') && cell.includes('auditor')
    expect(rows.map(cells => ({
      page: cells[0],
      sees: roles.filter((_, i) => cells[i + 1] !== 'not shown' && !forAuditors(cells[i + 1])),
      asAuditor: roles.filter((_, i) => forAuditors(cells[i + 1])),
    }))).toEqual(orgSettingsRegistry.all().map(def => ({
      page: (en as Record<string, string>)[def.titleKey],
      sees: roles.filter(role => pageAllowed(def, { role })),
      asAuditor: roles.filter(role => !pageAllowed(def, { role }) && pageAllowed(def, { role, auditor: true })),
    })))
  })

  test('General, Members, Workspaces, Git and Secrets are registered, each with a title key under web.settings and a page module', async () => {
    for (const id of ['general', 'members', 'workspaces', 'environments', 'git', 'secrets']) {
      const def = orgSettingsRegistry.page(id)
      expect(def).toBeDefined()
      expect(def!.titleKey).toStartWith('web.settings.')
    }
  })

  test('Single sign-on: order 65 and org.sso.manage (owners only), as PLT-18 step 9 registers it', () => {
    const def = orgSettingsRegistry.page('sso')!
    expect([def.titleKey, def.order, def.action]).toEqual(['web.sso.title', 65, 'org.sso.manage'])
    expect(ORG_ROLES.filter(role => pageAllowed(def, { role }))).toEqual(['owner'])
  })

  test('Environments: beside Workspaces, for every member, and only where its switch is on (MCH-3)', () => {
    const def = orgSettingsRegistry.page('environments')!
    expect([def.group, def.action, def.flag]).toEqual(['agents', undefined, 'cloud.environments'])
    expect(ORG_ROLES.filter(role => pageAllowed(def, { role }))).toEqual([...ORG_ROLES])
  })

  test('Machines: for owners and admins, also in a personal space, and only where its switch is on (MCH-9)', () => {
    const def = orgSettingsRegistry.page('machines')!
    expect([def.group, def.action, def.flag, def.teamOnly]).toEqual(['agents', 'machine.read', 'cloud.own_machines', undefined])
    expect(ORG_ROLES.filter(role => pageAllowed(def, { role }))).toEqual(['owner', 'admin'])
    expect(pageAllowed(def, { role: 'owner' }, true)).toBe(true)
  })

  test('Guests: beside Members, and guest.manage (owners and admins), as SGN-2.2 registers it', () => {
    const def = orgSettingsRegistry.page('guests')!
    expect([def.titleKey, def.order, def.action]).toEqual(['web.settings.guests.title', 25, 'guest.manage'])
    expect(ORG_ROLES.filter(role => pageAllowed(def, { role }))).toEqual(['owner', 'admin'])
  })

  test('Roles: beside Guests, for whoever may manage roles, also through an own role; not in a personal space, and only where its switch is on (CTL-3)', () => {
    const def = orgSettingsRegistry.page('roles')!
    expect([def.group, def.titleKey, def.order, def.action, def.flag, def.teamOnly]).toEqual(['people', 'web.roles.title', 27, 'role.manage', 'cloud.own_roles', true])
    expect(ORG_ROLES.filter(role => pageAllowed(def, { role }))).toEqual(['owner', 'admin'])
    expect(pageAllowed(def, { role: 'viewer', rights: ['roles.manage'] })).toBe(true)
    expect(pageAllowed(def, { role: 'viewer', rights: ['people.manage'] })).toBe(false)
  })

  test('Secrets: order 45 and secret.org.manage (owners and admins), as step 6 registers it', () => {
    const def = orgSettingsRegistry.page('secrets')!
    expect([def.titleKey, def.order, def.action]).toEqual(['web.settings.secrets.title', 45, 'secret.org.read'])
    expect(ORG_ROLES.filter(role => pageAllowed(def, { role }))).toEqual(['owner', 'admin'])
  })

  test('Connections: beside Knowledge, and knowledge.connect (owners and admins), as SRC-2 registers it', () => {
    const def = orgSettingsRegistry.page('connections')!
    expect([def.titleKey, def.order, def.action]).toEqual(['web.settings.connections.title', 205, 'knowledge.connect'])
    expect(ORG_ROLES.filter(role => pageAllowed(def, { role }))).toEqual(['owner', 'admin'])
  })

  test('Files nobody can read: below Connections, for the same people, as SRC-7 registers it', () => {
    const def = orgSettingsRegistry.page('unread-files')!
    expect([def.titleKey, def.order, def.action]).toEqual(['web.settings.unreadFiles.title', 206, 'knowledge.connect'])
    expect(ORG_ROLES.filter(role => pageAllowed(def, { role }))).toEqual(['owner', 'admin'])
  })

  test('no pending page (another issue\'s) is registered here yet under the same id with another owner', () => {
    for (const id of Object.keys(PENDING_PAGES)) expect(orgSettingsRegistry.page(id)).toBeUndefined()
  })
})

test('new parts of Studio: every member sees the page, also in a personal space, and only where Studio is on', () => {
  const def = orgSettingsRegistry.page('new-parts')!
  expect([def.titleKey, def.group, def.order, def.action, def.ofStudio]).toEqual(['web.settings.studioParts.title', 'agents', 220, undefined, true])
  for (const role of ORG_ROLES) for (const personal of [false, true]) expect(pageAllowed(def, { role }, personal)).toBe(true)
})

test('design of emails: every member sees the page, and only where Studio is on with the new part it belongs to (STP-3)', () => {
  const def = orgSettingsRegistry.page('mail-designs')!
  expect([def.titleKey, def.group, def.order, def.action, def.ofStudio, def.gap]).toEqual(['web.settings.mailDesigns.title', 'agents', 230, undefined, true, 'flw'])
  for (const role of ORG_ROLES) for (const personal of [false, true]) expect(pageAllowed(def, { role }, personal)).toBe(true)
  expect(settingsPath('acme-dev', 'mail-designs')).toBe('/o/acme-dev/settings/mail-designs')
})

test('settingsPath encodes the slug and page', () => {
  expect(settingsPath('acme-dev', 'members', '#invite')).toBe('/o/acme-dev/settings/members#invite')
  expect(settingsPath('a b', 'git')).toBe('/o/a%20b/settings/git')
})

test('PRQ-2: a page that is opened from another one belongs to a page of the navigation, beside it', () => {
  const under = orgSettingsRegistry.all().filter(p => p.under !== undefined)
  expect(ids(under)).toEqual(['automatic-review'])
  for (const p of under) {
    const parent = orgSettingsRegistry.page(p.under!)!
    expect([parent.under, parent.group]).toEqual([undefined, p.group])
  }
})

test('LST: every page of the navigation has a sign of its own, and no two pages share one', () => {
  const pages = orgSettingsRegistry.all()
  expect(ids(pages.filter(p => !pageIcons[p.id]))).toEqual([])
  const signs = pages.map(p => pageIcons[p.id]!)
  expect(ids(pages.filter((_, at) => signs.indexOf(signs[at]!) !== at))).toEqual([])
})

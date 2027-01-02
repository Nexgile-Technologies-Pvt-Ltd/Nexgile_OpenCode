/**
 * Spec project roles and the permission matrix (SPC-01 step 3), without PostgreSQL: the matrix cell by cell, the
 * organisation caps, organisation visibility, scopes, the approved lock and the resolvers PLT-04's `decide()` calls.
 * The same rules against the database: authz.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { ORG_ROLES, type OrgRole } from '@nexgile/platform-client'
import { fakeFileReader } from '../../../test/helpers/fake-db.ts'
import { SPECS_RESOURCE_ACTION_NAMES } from '../../authz/actions.ts'
import { decide, ResourceGrantRegistry } from '../../authz/authorize.ts'
import { POLICY, roleAllows } from '../../authz/policy.ts'
import type { Principal } from '../../http/context.ts'
import {
  actionsOfSpecsRole,
  authorizeSpecs,
  combineRoles,
  higherRole,
  registerSpecsResolver,
  registerSpecsResolvers,
  roleAllowsSpecs,
  SPECS_ACTIONS,
  SPECS_MATRIX,
  SPECS_ROLES,
  specsAction,
  specsCoreResolvers,
  SpecsForbidden,
  SpecsNotFound,
  type SpecsAction,
  type SpecsRole,
} from '../authz.ts'

// owner admin editor commenter viewer
const MATRIX: Record<SpecsAction, string> = {
  'project.view': '✓ ✓ ✓ ✓ ✓',
  'document.read': '✓ ✓ ✓ ✓ ✓',
  'document.comment': '✓ ✓ ✓ ✓ ·',
  'document.suggest': '✓ ✓ ✓ ✓ ·',
  'document.edit': '✓ ✓ ✓ · ·',
  'suggestion.decide': '✓ ✓ ✓ · ·',
  'comment.moderate': '✓ ✓ ✓ · ·',
  'spec.create': '✓ ✓ ✓ · ·',
  'version.name': '✓ ✓ ✓ · ·',
  'workItem.write': '✓ ✓ ✓ · ·',
  'repo.export': '✓ ✓ ✓ · ·',
  'spec.delete': '✓ ✓ · · ·',
  'version.restore': '✓ ✓ · · ·',
  'workItem.delete': '✓ ✓ · · ·',
  'repo.import': '✓ ✓ · · ·',
  'members.manage': '✓ ✓ · · ·',
  'repositories.manage': '✓ ✓ · · ·',
  'project.manage': '✓ ✓ · · ·',
  'project.delete': '✓ · · · ·',
  'phase.approve': '✓ ✓ · · ·',
  'phase.reopen': '✓ ✓ · · ·',
}

describe('the specs permission matrix', () => {
  test('has a row for every action and nothing else', () => {
    expect(Object.keys(MATRIX).sort()).toEqual([...SPECS_ACTIONS].sort())
  })

  for (const action of SPECS_ACTIONS) {
    const cells = MATRIX[action].split(' ')
    for (const [i, role] of SPECS_ROLES.entries()) {
      const want = cells[i] === '✓'
      test(`${role} ${want ? 'may' : 'may not'} ${action}`, () => expect(roleAllowsSpecs(role, action)).toBe(want))
    }
  }

  test('roles are nested: each role has every action of the role below it', () => {
    for (let i = 1; i < SPECS_ROLES.length; i++) {
      const higher = new Set(actionsOfSpecsRole(SPECS_ROLES[i - 1] as SpecsRole))
      for (const a of actionsOfSpecsRole(SPECS_ROLES[i] as SpecsRole)) expect(higher.has(a)).toBe(true)
    }
  })

  test('every specs action is a resource-only action of PLT-04, named specs.<action>', () => {
    expect(SPECS_ACTIONS.map(specsAction).sort()).toEqual([...SPECS_RESOURCE_ACTION_NAMES].sort())
    for (const a of SPECS_ACTIONS) expect(POLICY[specsAction(a)]).toBe('resource')
  })

  test('creating a project is an organisation action of owners, admins and editors, not the view-only role', () => {
    expect(ORG_ROLES.filter((r) => roleAllows(r, 'specs.project.create'))).toEqual(['owner', 'admin', 'editor'])
  })
})

describe('combineRoles: the effective role', () => {
  const cases: Array<[OrgRole | null, SpecsRole | null, 'private' | 'organisation', SpecsRole | null]> = [
    // not a member of the organisation: nothing, whatever the project says
    [null, 'owner', 'organisation', null],
    [null, null, 'organisation', null],
    // the project role of an organisation editor
    ['editor', 'owner', 'private', 'owner'],
    ['editor', 'commenter', 'private', 'commenter'],
    ['editor', null, 'private', null],
    // organisation visibility gives every member at least viewer
    ['editor', null, 'organisation', 'viewer'],
    ['editor', 'commenter', 'organisation', 'commenter'],
    // an organisation owner or admin acts as at least admin
    ['owner', null, 'private', 'admin'],
    ['admin', null, 'private', 'admin'],
    ['admin', 'viewer', 'organisation', 'admin'],
    ['owner', 'owner', 'private', 'owner'],
    // the view-only organisation role is capped at viewer
    ['viewer', 'owner', 'private', 'viewer'],
    ['viewer', 'editor', 'organisation', 'viewer'],
    ['viewer', null, 'organisation', 'viewer'],
    ['viewer', null, 'private', null],
  ]
  for (const [org, project, visibility, want] of cases) {
    test(`organisation ${org ?? 'none'}, project ${project ?? 'none'}, ${visibility} → ${want ?? 'none'}`, () => {
      expect(combineRoles(org, project, visibility)).toBe(want)
    })
  }

  test('higherRole', () => {
    expect(higherRole(null, 'viewer')).toBe('viewer')
    expect(higherRole('editor', null)).toBe('editor')
    expect(higherRole('commenter', 'admin')).toBe('admin')
  })
})

// ---- the resolvers through PLT-04's decide(), on a fake transaction ----

const ORG = '01a2273d-97a2-7000-9e62-000000000001'
const OTHER_ORG = '01a2273d-97a2-7000-9e62-000000000002'
const PROJECT = '01a2273d-97a2-7000-9e62-0000000000a1'
const SPEC = '01a2273d-97a2-7000-9e62-0000000000b1'
const DOC = '01a2273d-97a2-7000-9e62-0000000000c1'
const USER = '01a2273d-97a2-7000-9e62-0000000000d1'

interface World {
  orgRole: OrgRole | null
  projectRole: SpecsRole | null
  visibility: 'private' | 'organisation'
  archived?: boolean
  lock?: 'none' | 'approved'
  specDeleted?: boolean
  /** KB-3: the organisation's knowledge project (`org_knowledge`) instead of a project of people. */
  kind?: 'project' | 'org_knowledge'
}

/** A transaction that answers each query of the specs resolvers and of `decide()` by its name. */
function fakeTx(w: World, queries: string[] = []): OrgTx {
  const answer = (name: string): unknown[] => {
    queries.push(name)
    switch (name) {
      case 'authz.membership':
        return w.orgRole ? [{ role: w.orgRole }] : []
      case 'specs.authz.role':
        return w.orgRole ? [{ who: { role: w.orgRole }, projectRole: w.projectRole }] : []
      case 'specs.authz.project':
        return w.archived ? [] : [{ id: PROJECT, visibility: w.visibility, kind: w.kind ?? 'project' }]
      case 'specs.authz.any_project':
        return (w.kind ?? 'project') === 'project' ? [{ id: PROJECT, visibility: w.visibility }] : []
      case 'specs.project.of_key':
        return w.archived ? [] : [{ id: PROJECT }]
      case 'specs.authz.spec':
        return [{ projectId: PROJECT }]
      case 'specs.authz.document':
        return [{ projectId: PROJECT, lock: w.lock ?? 'none', deleted: w.specDeleted ?? false }]
      default:
        throw new Error(`unexpected query ${name}`)
    }
  }
  const named = (name: string) => (async () => answer(name)) as unknown as OrgTx['sql']
  return { orgId: ORG, sql: named('tx'), named, fragment: (() => ({})) as unknown as OrgTx['fragment'], ...fakeFileReader }
}

const person = (userId = USER): Principal => ({ kind: 'user', userId, sessionId: 's' })

function registry(): ResourceGrantRegistry {
  const r = new ResourceGrantRegistry()
  registerSpecsResolvers(r)
  return r
}

async function decideOn(w: World, action: SpecsAction, resource: { type: string; id: string; orgId?: string }, principal: Principal = person()) {
  return decide(fakeTx(w), principal, specsAction(action), { orgId: ORG, resource: { orgId: ORG, ...resource } }, registry())
}

describe('the spec_project, spec_project_key, spec and spec_document resolvers', () => {
  test('a project role gives exactly its matrix row on the project, the spec and the document', async () => {
    for (const role of SPECS_ROLES) {
      for (const action of SPECS_ACTIONS) {
        const want = roleAllowsSpecs(role, action)
        for (const resource of [
          { type: 'spec_project', id: PROJECT },
          { type: 'spec_project_events', id: PROJECT },
          { type: 'spec_project_key', id: 'NEX' },
          { type: 'spec', id: SPEC },
          { type: 'spec_document', id: DOC },
        ]) {
          const d = await decideOn({ orgRole: 'editor', projectRole: role, visibility: 'private' }, action, resource)
          expect({ role, action, type: resource.type, allow: d.allow }).toEqual({ role, action, type: resource.type, allow: want })
          if (!d.allow) expect(d.status).toBe(403)
        }
      }
    }
  })

  test("KB-3: the organisation's knowledge project answers 404 as a project, while its event stream and its documents give only the note actions", async () => {
    const hidden = (orgRole: OrgRole, projectRole: SpecsRole | null): World => ({ orgRole, projectRole, visibility: 'organisation', kind: 'org_knowledge' })
    for (const type of ['spec_project', 'spec_project_any']) {
      expect(await decideOn(hidden('owner', 'admin'), 'project.view', { type, id: PROJECT })).toMatchObject({ allow: false, status: 404 })
    }
    // every member reads (and so hears the event stream); owners and admins (project role admin) write
    for (const orgRole of ['owner', 'admin', 'editor', 'viewer'] as const) {
      const role = orgRole === 'owner' || orgRole === 'admin' ? 'admin' : null
      expect((await decideOn(hidden(orgRole, role), 'document.read', { type: 'spec_project_events', id: PROJECT })).allow).toBe(true)
      expect((await decideOn(hidden(orgRole, role), 'document.read', { type: 'spec_document', id: DOC })).allow).toBe(true)
      expect((await decideOn(hidden(orgRole, role), 'document.edit', { type: 'spec_document', id: DOC })).allow).toBe(role === 'admin')
      // no project action, even for its admins
      for (const action of ['project.view', 'project.manage', 'spec.create', 'members.manage'] as const) {
        expect(await decideOn(hidden(orgRole, role), action, { type: 'spec_project_events', id: PROJECT })).toMatchObject({ allow: false, status: 403 })
      }
    }
    // not a member of the organisation: nothing
    expect(await decideOn(hidden(null as unknown as OrgRole, null), 'document.read', { type: 'spec_project_events', id: PROJECT })).toMatchObject({ allow: false, status: 404 })
  })

  test('not a member of the organisation: 404 before any resolver query', async () => {
    const queries: string[] = []
    const d = await decide(fakeTx({ orgRole: null, projectRole: 'owner', visibility: 'organisation' }, queries), person(), 'specs.project.view', { orgId: ORG, resource: { type: 'spec_project', id: PROJECT, orgId: ORG } }, registry())
    expect(d).toEqual({ allow: false, reason: 'not_member', status: 404 })
    expect(queries).toEqual(['authz.membership'])
  })

  test('a member without a role on a private project gets 404 (the project does not show); with organisation visibility, viewer', async () => {
    const hidden = await decideOn({ orgRole: 'editor', projectRole: null, visibility: 'private' }, 'project.view', { type: 'spec_project', id: PROJECT })
    expect(hidden).toEqual({ allow: false, reason: 'resource', status: 404 })
    expect((await decideOn({ orgRole: 'editor', projectRole: null, visibility: 'organisation' }, 'document.read', { type: 'spec_document', id: DOC })).allow).toBe(true)
    expect(await decideOn({ orgRole: 'editor', projectRole: null, visibility: 'organisation' }, 'document.comment', { type: 'spec_document', id: DOC })).toMatchObject({ allow: false, status: 403 })
  })

  test('the view-only organisation role is capped at viewer; an organisation admin acts as admin', async () => {
    expect(await decideOn({ orgRole: 'viewer', projectRole: 'owner', visibility: 'private' }, 'document.comment', { type: 'spec_project', id: PROJECT })).toMatchObject({ allow: false, status: 403 })
    expect((await decideOn({ orgRole: 'viewer', projectRole: 'owner', visibility: 'private' }, 'document.read', { type: 'spec_project', id: PROJECT })).allow).toBe(true)
    expect((await decideOn({ orgRole: 'admin', projectRole: null, visibility: 'private' }, 'members.manage', { type: 'spec_project', id: PROJECT })).allow).toBe(true)
    // SPJ-2: an organisation owner or admin archives any project; an organisation editor only one they own
    expect((await decideOn({ orgRole: 'owner', projectRole: null, visibility: 'private' }, 'project.delete', { type: 'spec_project', id: PROJECT })).allow).toBe(true)
    expect((await decideOn({ orgRole: 'admin', projectRole: null, visibility: 'private' }, 'project.delete', { type: 'spec_project', id: PROJECT })).allow).toBe(true)
    expect(await decideOn({ orgRole: 'admin', projectRole: null, visibility: 'private' }, 'members.manage', { type: 'spec_project', id: PROJECT })).toMatchObject({ allow: true })
    expect(await decideOn({ orgRole: 'editor', projectRole: 'admin', visibility: 'private' }, 'project.delete', { type: 'spec_project', id: PROJECT })).toMatchObject({ allow: false, status: 403 })
    expect((await decideOn({ orgRole: 'editor', projectRole: 'owner', visibility: 'private' }, 'project.delete', { type: 'spec_project', id: PROJECT })).allow).toBe(true)
    // the view-only role, even a project owner, may not
    expect(await decideOn({ orgRole: 'viewer', projectRole: 'owner', visibility: 'private' }, 'project.delete', { type: 'spec_project', id: PROJECT })).toMatchObject({ allow: false, status: 403 })
  })

  test('SPJ-2: spec_project_any answers for an archived project and a live one, with the same rights as spec_project', async () => {
    const archived = { type: 'spec_project_any', id: PROJECT }
    // a live project resolves too (the restore route answers it 409 not_archived)
    expect((await decideOn({ orgRole: 'owner', projectRole: 'owner', visibility: 'private' }, 'project.delete', archived)).allow).toBe(true)
    for (const [world, allow] of [
      [{ orgRole: 'editor', projectRole: 'owner' }, true],
      [{ orgRole: 'owner', projectRole: null }, true],
      [{ orgRole: 'admin', projectRole: null }, true],
      [{ orgRole: 'editor', projectRole: 'admin' }, false],
      [{ orgRole: 'editor', projectRole: 'editor' }, false],
      [{ orgRole: 'viewer', projectRole: 'owner' }, false],
    ] as const) {
      const d = await decideOn({ ...world, visibility: 'private', archived: true }, 'project.delete', archived)
      expect({ world, allow: d.allow }).toEqual({ world, allow })
      if (!d.allow) expect(d.status).toBe(403)
    }
    // no role on a private archived project: 404, so its id does not leak
    expect(await decideOn({ orgRole: 'editor', projectRole: null, visibility: 'private', archived: true }, 'project.delete', archived)).toMatchObject({ allow: false, status: 404 })
    expect(await decideOn({ orgRole: 'owner', projectRole: 'owner', visibility: 'private', archived: true }, 'project.delete', { ...archived, id: 'not-a-uuid' })).toMatchObject({ allow: false, status: 404 })
  })

  test('an approved document refuses document.edit to everyone, and nothing else', async () => {
    for (const role of SPECS_ROLES) {
      const edit = await decideOn({ orgRole: 'editor', projectRole: role, visibility: 'private', lock: 'approved' }, 'document.edit', { type: 'spec_document', id: DOC })
      expect(edit.allow).toBe(false)
      const read = await decideOn({ orgRole: 'editor', projectRole: role, visibility: 'private', lock: 'approved' }, 'document.read', { type: 'spec_document', id: DOC })
      expect(read.allow).toBe(true)
    }
    // the spec itself is not locked by one approved document
    expect((await decideOn({ orgRole: 'editor', projectRole: 'editor', visibility: 'private', lock: 'approved' }, 'document.edit', { type: 'spec_project', id: PROJECT })).allow).toBe(true)
  })

  test('an archived project, a document of a deleted spec, a malformed id and a reference to another organisation are 404', async () => {
    const owner: World = { orgRole: 'owner', projectRole: 'owner', visibility: 'private' }
    expect(await decideOn({ ...owner, archived: true }, 'project.view', { type: 'spec_project', id: PROJECT })).toMatchObject({ allow: false, status: 404 })
    expect(await decideOn({ ...owner, specDeleted: true }, 'document.read', { type: 'spec_document', id: DOC })).toMatchObject({ allow: false, status: 404 })
    expect(await decideOn(owner, 'project.view', { type: 'spec_project', id: 'not-a-uuid' })).toMatchObject({ allow: false, status: 404 })
    expect(await decideOn(owner, 'project.view', { type: 'spec_project', id: PROJECT, orgId: OTHER_ORG })).toMatchObject({ allow: false, status: 404 })
  })

  test('a project by key: a key that is not one (lower case, too long, a UUID) is 404 without a query; an archived one too', async () => {
    const owner: World = { orgRole: 'owner', projectRole: 'owner', visibility: 'private' }
    for (const key of ['nex', 'N', 'NEXGILE', PROJECT, 'NE X', '']) {
      const queries: string[] = []
      const d = await decide(fakeTx(owner, queries), person(), 'specs.project.view', { orgId: ORG, resource: { type: 'spec_project_key', id: key, orgId: ORG } }, registry())
      expect({ key, d }).toEqual({ key, d: { allow: false, reason: 'resource', status: 404 } })
      expect(queries).toEqual(['authz.membership'])
    }
    expect(await decideOn({ ...owner, archived: true }, 'project.view', { type: 'spec_project_key', id: 'NEX' })).toMatchObject({ allow: false, status: 404 })
  })

  test('API token scopes only narrow the role', async () => {
    // PLT-14: a token's scopes name actions through src/authz/scopes.ts; no scope covers a specs action until HND-06
    // adds specs:read and specs:write, so a token reaches nothing here whatever its owner's role.
    const token = (scopes: string[]) => ({ kind: 'api_token', tokenId: 't1', orgId: ORG, tokenKind: 'personal', userId: USER, scopes, serviceRole: null }) as unknown as Principal
    const w: World = { orgRole: 'editor', projectRole: 'editor', visibility: 'private' }
    expect((await decideOn(w, 'document.read', { type: 'spec_document', id: DOC })).allow).toBe(true)
    for (const scopes of [['org:read', 'workspaces:write'], ['specs.document.read'], []]) {
      expect(await decideOn(w, 'document.read', { type: 'spec_document', id: DOC }, token(scopes))).toEqual({ allow: false, reason: 'scope', status: 403 })
    }
    // the role still decides for a person: a project viewer may not edit
    expect(await decideOn({ ...w, projectRole: 'viewer' }, 'document.edit', { type: 'spec_document', id: DOC })).toMatchObject({ allow: false, status: 403 })
  })
})

describe('authorizeSpecs (code that is not a route)', () => {
  const actor = { userId: USER, source: 'agent' as const }
  test('allows by the matrix, 403 SpecsForbidden, 404 SpecsNotFound', async () => {
    await authorizeSpecs(fakeTx({ orgRole: 'editor', projectRole: 'editor', visibility: 'private' }), actor, 'document.edit', { projectId: PROJECT, documentId: DOC }, registry())
    await expect(authorizeSpecs(fakeTx({ orgRole: 'editor', projectRole: 'commenter', visibility: 'private' }), actor, 'document.edit', { projectId: PROJECT, documentId: DOC }, registry())).rejects.toBeInstanceOf(SpecsForbidden)
    await expect(authorizeSpecs(fakeTx({ orgRole: null, projectRole: null, visibility: 'private' }), actor, 'document.read', { projectId: PROJECT }, registry())).rejects.toBeInstanceOf(SpecsNotFound)
    const forbidden = await authorizeSpecs(fakeTx({ orgRole: 'editor', projectRole: 'viewer', visibility: 'private' }), actor, 'spec.create', { projectId: PROJECT }, registry()).catch((e: unknown) => e)
    expect((forbidden as SpecsForbidden).status).toBe(403)
    expect((forbidden as SpecsForbidden).code).toBe('forbidden')
  })

  test("an agent's scopes narrow what its person may do", async () => {
    const tx = fakeTx({ orgRole: 'editor', projectRole: 'owner', visibility: 'private' })
    await authorizeSpecs(tx, { ...actor, scopes: ['specs.document.read'] }, 'document.read', { projectId: PROJECT, documentId: DOC }, registry())
    await expect(authorizeSpecs(tx, { ...actor, scopes: ['specs.document.read'] }, 'document.edit', { projectId: PROJECT, documentId: DOC }, registry())).rejects.toBeInstanceOf(SpecsForbidden)
  })
})

describe('registering resolvers', () => {
  test('the core types (SPJ-2 adds spec_project_any, EDT-7 spec_document_shared, DOC-3 spec_design_category, KB-3 spec_project_events, SCP-7 spec_project_demands, RPL-9 spec_project_record); registerSpecsResolvers twice changes nothing; another type of a later issue registers once', () => {
    const r = new ResourceGrantRegistry()
    registerSpecsResolvers(r)
    registerSpecsResolvers(r)
    expect(r.types()).toEqual(['spec', 'spec_design_category', 'spec_document', 'spec_document_shared', 'spec_project', 'spec_project_any', 'spec_project_demands', 'spec_project_events', 'spec_project_key', 'spec_project_record'])
    expect(specsCoreResolvers().map((x) => x.type)).toEqual(['spec_project', 'spec_project_any', 'spec_project_record', 'spec_project_events', 'spec_project_demands', 'spec_project_key', 'spec', 'spec_document', 'spec_document_shared', 'spec_design_category'])
    registerSpecsResolver('spec_comment', async () => PROJECT, r)
    expect(() => registerSpecsResolver('spec_comment', async () => PROJECT, r)).toThrow('already registered')
  })

  test("a later issue's resolver gives its object the project's role", async () => {
    const r = new ResourceGrantRegistry()
    registerSpecsResolver('spec_comment', async (_tx, id) => (id === DOC ? PROJECT : null), r)
    const tx = fakeTx({ orgRole: 'editor', projectRole: 'commenter', visibility: 'private' })
    expect((await decide(tx, person(), 'specs.document.comment', { orgId: ORG, resource: { type: 'spec_comment', id: DOC, orgId: ORG } }, r)).allow).toBe(true)
    expect(await decide(tx, person(), 'specs.comment.moderate', { orgId: ORG, resource: { type: 'spec_comment', id: DOC, orgId: ORG } }, r)).toMatchObject({ allow: false, status: 403 })
    expect(await decide(tx, person(), 'specs.document.comment', { orgId: ORG, resource: { type: 'spec_comment', id: SPEC, orgId: ORG } }, r)).toMatchObject({ allow: false, status: 404 })
  })
})

describe('docs/specs/roles.md', () => {
  test('its matrix is SPECS_MATRIX, action by action and role by role', async () => {
    const doc = await Bun.file(new URL('../../../../../docs/specs/roles.md', import.meta.url)).text()
    const rows = doc
      .split('\n')
      .filter((l) => /^\| `[a-zA-Z.]+` \|/.test(l))
      .map((l) => l.split('|').map((c) => c.trim()))
    const documented = Object.fromEntries(rows.map((cells) => [(cells[1] as string).replaceAll('`', ''), SPECS_ROLES.filter((_, i) => cells[2 + i] === 'yes')]))
    expect(documented).toEqual(Object.fromEntries(SPECS_ACTIONS.map((a) => [a, SPECS_ROLES.filter((r) => SPECS_MATRIX[a].includes(r))])))
    expect(rows.every((cells) => cells.slice(2, 7).every((c) => c === 'yes' || c === ''))).toBe(true)
  })
})

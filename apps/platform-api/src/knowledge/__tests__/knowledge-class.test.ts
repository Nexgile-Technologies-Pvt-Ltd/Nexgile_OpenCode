/**
 * PLT-17's `knowledge` object class as SAG-02 fills it in (step 1): bucket, key prefix, size limit, accepted types,
 * lifetime and quota; `canRead` for each role on a project file and on an organisation file (the resolver's reads
 * answered by a fake transaction, by query name); `onReady` and `onRejected` move only the current version of an
 * uploading file. That a class without `onReady` still becomes `ready` as before is checked against PostgreSQL in
 * knowledge.integration.ts. This issue adds no store of its own, so there is no store test here.
 */
import { describe, expect, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import type { OrgRole } from '@nexgile/platform-client'
import { KNOWLEDGE_RECORDING_CONTENT_TYPES } from '@nexgile/platform-client/schemas/knowledge-recordings'
import type { Principal, RequestContext } from '../../http/context.ts'
import { MAX_BROWSER_UPLOAD_BYTES, OBJECT_CLASSES, acceptsType, objectClassesFor, type ObjectRow } from '../../modules/storage/classes.ts'
import { objectKey } from '../../modules/storage/keys.ts'
import { combineRoles, type SpecsRole } from '../../specs/authz.ts'
import { knowledgeActionsIn } from '../authz.ts'
import { DEFAULT_KNOWLEDGE_CONFIG } from '../config.ts'
import { KNOWLEDGE_CONTENT_TYPES } from '../limits.ts'
import { canReadKnowledgeObject, fileIdOfOwnerRef, knowledgeObjectReady, knowledgeObjectRejected, ownerRefOf, withKnowledgeLimits } from '../object-class.ts'

const ORG = '0195d8a4-6c1e-7a00-8000-00000000a001'
const OTHER_ORG = '0195d8a4-6c1e-7a00-8000-00000000b001'
const PROJECT = '0195d8a4-6c1e-7a00-8000-00000000c001'
const FILE = '0195d8a4-6c1e-7a00-8000-00000000d001'
const OBJECT = '0195d8a4-6c1e-7a00-8000-00000000e001'
const ME = '0195d8a4-6c1e-7a00-8000-00000000f001'

interface World {
  /** The file's project (null: an organisation file); undefined: no such file. */
  fileProject?: string | null
  orgRole: OrgRole | null
  projectRole: SpecsRole | null
  visibility: 'private' | 'organisation'
  /** For onReady/onRejected: the version the object holds, and the file's state. */
  version?: { version: number; status: string; currentVersion: number } | null
  /** DSI-6: what is known of the version's personal data (default: looked at, none found). */
  personalData?: string | null
  fileStatus?: string
}

/** A transaction that answers each named query from `world` and records the statements it was given. */
function fakeTx(world: World, orgId = ORG) {
  const calls: Array<{ name: string; text: string; values: unknown[] }> = []
  const answer = (name: string, text: string): Record<string, unknown>[] & { count?: number } => {
    switch (name) {
      case 'knowledge.authz.file_for':
        return world.fileProject === undefined ? [] : [{ projectId: world.fileProject }]
      case 'knowledge.authz.org_role':
        return world.orgRole ? [{ who: { role: world.orgRole } }] : []
      case 'specs.authz.project':
        return [{ id: PROJECT, visibility: world.visibility, kind: 'project' }]
      case 'specs.authz.role':
        return world.orgRole ? [{ who: { role: world.orgRole }, projectRole: world.projectRole }] : []
      case 'knowledge.object_version':
        return world.version ? [world.version] : []
      case 'knowledge.object_open':
        return [{ state: world.personalData === undefined ? 'clear' : world.personalData, version: 2, currentVersion: 2, fileStatus: world.fileStatus ?? 'ready', contentType: 'text/csv' }]
      case 'jobs.enqueue':
        return Object.assign([], { count: 1 })
      default:
        return Object.assign([], { count: text.trim().startsWith('update') ? 1 : 0 })
    }
  }
  const tag = (name: string) => (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?')
    calls.push({ name, text, values })
    return Promise.resolve(answer(name, text))
  }
  const readFilesAs = (_reader: unknown, read: () => Promise<unknown>) => read()
  const openPrivateAreas = (read: () => Promise<unknown>) => read()
  const tx = { orgId, sql: tag('tx'), named: tag, fragment: () => ({}), readFilesAs, openPrivateAreas } as unknown as OrgTx
  return { tx, calls }
}

const object = (o: Partial<ObjectRow> = {}): ObjectRow =>
  ({ id: OBJECT, orgId: ORG, ownerUserId: null, class: 'knowledge', ownerRef: ownerRefOf(FILE), state: 'ready', createdBy: ME, ...o }) as ObjectRow

const user: Principal = { kind: 'user', userId: ME, sessionId: 's' } as Principal
const ctxIn = (tx: OrgTx, principal: Principal = user) => ({ principal, org: { orgId: tx.orgId, role: 'editor', tx } }) as unknown as RequestContext

describe('the class', () => {
  test('objects bucket, owner SAG-02, the eight types, browser and server uploads, kept until deleted, counted', () => {
    const spec = OBJECT_CLASSES.knowledge
    expect(spec).toMatchObject({ bucket: 'objects', owner: 'SAG-02', uploadedBy: 'both', retentionDays: null, countsTowardQuota: true, maxBytes: 50 * 1024 * 1024 })
    expect(spec.contentTypes).toEqual(KNOWLEDGE_CONTENT_TYPES)
    expect(spec.maxBytes).toBeLessThanOrEqual(MAX_BROWSER_UPLOAD_BYTES)
    expect(typeof spec.onReady).toBe('function')
    expect(typeof spec.onRejected).toBe('function')
    expect(acceptsType(spec, 'application/x-msdownload')).toBe(false)
    expect(acceptsType(spec, 'application/pdf')).toBe(true)
    for (const env of ['development', 'test', 'staging', 'production'] as const) expect(Object.keys(objectClassesFor(env))).toContain('knowledge')
  })

  test("keys live under the organisation's knowledge/ prefix, from ids only", () => {
    expect(objectKey({ class: 'knowledge', orgId: ORG, ownerUserId: null, id: OBJECT })).toBe(`orgs/${ORG}/knowledge/${OBJECT}`)
  })

  test('withKnowledgeLimits sets the size limits from KNOWLEDGE_FILE_MAX_BYTES and KNOWLEDGE_RECORDING_MAX_BYTES and leaves every other class alone', () => {
    const limited = withKnowledgeLimits(OBJECT_CLASSES, { fileMaxBytes: 1024, recordingMaxBytes: 2048 })
    expect(limited.knowledge.maxBytes).toBe(1024)
    expect(OBJECT_CLASSES.knowledge.maxBytes).toBe(DEFAULT_KNOWLEDGE_CONFIG.fileMaxBytes)
    expect(limited.knowledge_recording.maxBytes).toBe(2048)
    expect(OBJECT_CLASSES.knowledge_recording.maxBytes).toBe(DEFAULT_KNOWLEDGE_CONFIG.recordingMaxBytes)
    for (const name of Object.keys(OBJECT_CLASSES).filter((n) => n !== 'knowledge' && n !== 'knowledge_recording')) expect(limited[name as keyof typeof limited]).toBe(OBJECT_CLASSES[name as keyof typeof OBJECT_CLASSES])
  })

  test('DRD-14: recordings have a class of their own, and no knowledge file is one', () => {
    const spec = OBJECT_CLASSES.knowledge_recording
    expect(spec).toMatchObject({ bucket: 'objects', owner: 'DRD-14', uploadedBy: 'browser', retentionDays: null, countsTowardQuota: true })
    for (const type of KNOWLEDGE_RECORDING_CONTENT_TYPES) {
      expect(acceptsType(spec, type)).toBe(true)
      expect(acceptsType(OBJECT_CLASSES.knowledge, type)).toBe(false)
    }
    expect(acceptsType(spec, 'application/pdf')).toBe(false)
  })

  test('owner references: knowledge_file:<uuid> only', () => {
    expect(fileIdOfOwnerRef(ownerRefOf(FILE))).toBe(FILE)
    for (const bad of [null, undefined, '', FILE, `knowledge_file:${FILE}:2`, 'knowledge_file:nope', `export:${FILE}`]) expect(fileIdOfOwnerRef(bad)).toBeNull()
  })
})

describe('canRead for each role', () => {
  const ORG_ROLES_ALL: Array<OrgRole | null> = ['owner', 'admin', 'editor', 'viewer', null]
  const PROJECT_ROLES: Array<SpecsRole | null> = ['owner', 'admin', 'editor', 'commenter', 'viewer', null]

  test('a project file: whoever has a role on the project (a private project: members, organisation owners and admins)', async () => {
    for (const visibility of ['private', 'organisation'] as const) {
      for (const orgRole of ORG_ROLES_ALL) {
        for (const projectRole of PROJECT_ROLES) {
          const { tx } = fakeTx({ fileProject: PROJECT, orgRole, projectRole, visibility })
          const expected = combineRoles(orgRole, projectRole, visibility) !== null
          expect([visibility, orgRole, projectRole, await canReadKnowledgeObject(ctxIn(tx), object())]).toEqual([visibility, orgRole, projectRole, expected])
        }
      }
    }
  })

  test('an organisation file: every member, nobody else', async () => {
    for (const orgRole of ORG_ROLES_ALL) {
      const { tx } = fakeTx({ fileProject: null, orgRole, projectRole: null, visibility: 'private' })
      expect([orgRole, await canReadKnowledgeObject(ctxIn(tx), object())]).toEqual([orgRole, orgRole !== null])
    }
  })

  test('manage: project Editors and above, organisation owners and admins', () => {
    const manages = (scope: Parameters<typeof knowledgeActionsIn>[0]) => knowledgeActionsIn(scope)?.has('knowledge.manage') ?? null
    expect(PROJECT_ROLES.map((role) => manages({ kind: 'project', role }))).toEqual([true, true, true, false, false, null])
    expect(ORG_ROLES_ALL.map((orgRole) => manages({ kind: 'org', who: orgRole }))).toEqual([true, true, false, false, null])
  })

  test('no file, a deleted one, another organisation, no owner reference or no transaction: false', async () => {
    const member: World = { fileProject: PROJECT, orgRole: 'owner', projectRole: 'owner', visibility: 'organisation' }
    expect(await canReadKnowledgeObject(ctxIn(fakeTx({ ...member, fileProject: undefined }).tx), object())).toBe(false)
    expect(await canReadKnowledgeObject(ctxIn(fakeTx(member).tx), object({ orgId: OTHER_ORG }))).toBe(false)
    expect(await canReadKnowledgeObject(ctxIn(fakeTx(member).tx), object({ ownerRef: null }))).toBe(false)
    expect(await canReadKnowledgeObject({ principal: user } as RequestContext, object())).toBe(false)
    expect(await canReadKnowledgeObject(ctxIn(fakeTx(member).tx, { kind: 'anonymous' } as Principal), object())).toBe(false)
  })

  test('DSI-6: nobody reads a version that waits for a decision, is being hidden, was refused, or was not looked at yet', async () => {
    const owner: World = { fileProject: null, orgRole: 'owner', projectRole: null, visibility: 'private' }
    const reads = (world: Partial<World>) => canReadKnowledgeObject(ctxIn(fakeTx({ ...owner, ...world }).tx), object())
    for (const personalData of ['held', 'hide', 'refused']) expect([personalData, await reads({ personalData })]).toEqual([personalData, false])
    for (const personalData of ['clear', 'hidden', 'kept', 'listed', 'unread']) expect([personalData, await reads({ personalData })]).toEqual([personalData, true])
    for (const [fileStatus, open] of [['uploading', false], ['processing', false], ['ready', true], ['failed', true]] as const) expect([fileStatus, await reads({ personalData: null, fileStatus })]).toEqual([fileStatus, open])
  })

  test('a token reads only with a scope that covers knowledge.read', async () => {
    const member: World = { fileProject: null, orgRole: 'editor', projectRole: null, visibility: 'private' }
    const token = (scopes: string[]) => ({ kind: 'api_token', tokenId: 't', orgId: ORG, tokenKind: 'personal', userId: ME, scopes, serviceRole: null }) as Principal
    expect(await canReadKnowledgeObject(ctxIn(fakeTx(member).tx, token(['org:read'])), object())).toBe(false)
  })
})

describe('the ready and rejected hooks', () => {
  const uploading = { version: 2, status: 'uploading', currentVersion: 2 }
  const base: World = { orgRole: 'editor', projectRole: null, visibility: 'private' }

  test('onReady: the current version of an uploading file becomes processing and knowledge.ingest is enqueued once', async () => {
    const { tx, calls } = fakeTx({ ...base, version: uploading })
    await knowledgeObjectReady(tx, object())
    const update = calls.find((c) => c.name === 'knowledge.processing')!
    expect(update.text).toContain("status = 'processing'")
    expect(update.values).toEqual([FILE, ORG, 2])
    const job = calls.find((c) => c.name === 'jobs.enqueue')!
    expect(job.values).toContain('knowledge.ingest')
    expect(job.values).toContain(`knowledge-ingest:${FILE}:2:${OBJECT}`)
    expect(job.values).toContainEqual({ fileId: FILE, version: 2 })
    expect(job.values).toContain(3)
    expect(calls.filter((c) => c.name === 'jobs.enqueue')).toHaveLength(1)
  })

  test('onReady changes nothing for an older version, a file no longer uploading, or an object without its version row', async () => {
    for (const version of [{ ...uploading, currentVersion: 3 }, { ...uploading, status: 'deleted' }, { ...uploading, status: 'ready' }, null]) {
      const { tx, calls } = fakeTx({ ...base, version })
      await knowledgeObjectReady(tx, object())
      expect(calls.map((c) => c.name)).toEqual(['knowledge.object_version'])
    }
    const { tx, calls } = fakeTx({ ...base, version: uploading })
    await knowledgeObjectReady(tx, object({ ownerRef: 'export:x' }))
    expect(calls).toEqual([])
  })

  test('onRejected: the current version of an uploading file fails with upload_rejected; nothing is enqueued', async () => {
    const { tx, calls } = fakeTx({ ...base, version: uploading })
    await knowledgeObjectRejected(tx, object({ state: 'rejected' }))
    // the version lets go of the object, or it would be deleted with it and could not be tried again
    expect(calls.map((c) => c.name)).toEqual(['knowledge.object_version', 'knowledge.upload_rejected', 'knowledge.detach_rejected_upload'])
    expect(calls[1]!.text).toContain("failed_reason = 'upload_rejected'")
  })
})

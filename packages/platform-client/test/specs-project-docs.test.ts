/** The product and steering document routes and bodies (SPC-08): what a body accepts and refuses before the server sees it. */
import { describe, expect, test } from 'bun:test'
import {
  CreateProjectDocBody,
  ERROR_CODES,
  ListProjectDocsQuery,
  PROJECT_DOC_NAME_PATTERN,
  ProjectDocumentSummary,
  ROUTES,
  SPECS_PROJECT_DOCS_ROUTES,
  StarterSetResult,
  UpdateProjectDocBody,
} from '@nexgile/platform-client'

describe('project document routes', () => {
  test('five organisation routes of a session; create answers 201 and takes an Idempotency-Key, delete 204', () => {
    expect(Object.values(SPECS_PROJECT_DOCS_ROUTES).map((r) => `${r.method} ${r.path} ${r.id}`)).toEqual([
      'GET /api/v1/orgs/:orgId/spec-projects/:projectId/documents specs.projectDocs.list',
      'POST /api/v1/orgs/:orgId/spec-projects/:projectId/documents specs.projectDocs.create',
      'POST /api/v1/orgs/:orgId/spec-projects/:projectId/documents/starter-set specs.projectDocs.starterSet',
      'PATCH /api/v1/orgs/:orgId/documents/:documentId specs.projectDocs.update',
      'DELETE /api/v1/orgs/:orgId/documents/:documentId specs.projectDocs.delete',
    ])
    for (const r of Object.values(SPECS_PROJECT_DOCS_ROUTES)) {
      expect(ROUTES[r.id]).toBe(r as never)
      expect({ auth: r.auth, scope: r.scope }).toEqual({ auth: 'session', scope: 'org' })
    }
    const create = SPECS_PROJECT_DOCS_ROUTES['specs.projectDocs.create']
    expect({ status: create.status, idempotency: create.idempotency }).toEqual({ status: 201, idempotency: 'supported' })
    expect(SPECS_PROJECT_DOCS_ROUTES['specs.projectDocs.delete'].status).toBe(204)
  })

  test('the error codes and their statuses', () => {
    expect({ name_taken: ERROR_CODES.name_taken.status, name_locked: ERROR_CODES.name_locked.status }).toEqual({ name_taken: 409, name_locked: 409 })
    expect(ERROR_CODES.name_taken.i18nKey).toBe('specs.productDocs.errors.nameTaken')
    expect(ERROR_CODES.name_locked.i18nKey).toBe('specs.productDocs.errors.nameLocked')
  })
})

describe('project document bodies', () => {
  const ok = { kind: 'steering', name: 'api-rules', title: 'API rules' }

  test('a create takes kind, name, title and an optional starter template', () => {
    expect(CreateProjectDocBody.parse(ok)).toEqual(ok as never)
    expect(CreateProjectDocBody.parse({ ...ok, template: 'tech' }).template).toBe('tech')
    expect(CreateProjectDocBody.parse({ ...ok, title: '  Spaced  ' }).title).toBe('Spaced')
  })

  test.each([
    ['an unknown field', { ...ok, markdown: '# x' }],
    ['a path as name', { ...ok, name: '../tech' }],
    ['a capital letter', { ...ok, name: 'Tech' }],
    ['65 characters', { ...ok, name: 'a'.repeat(65) }],
    ['a dot', { ...ok, name: 'tech.md' }],
    ['a leading dash', { ...ok, name: '-tech' }],
    ['an empty name', { ...ok, name: '' }],
    ['the system design kind', { ...ok, kind: 'system_design' }],
    ['a spec kind', { ...ok, kind: 'requirements' }],
    ['an unknown template', { ...ok, template: 'design' }],
    ['an empty title', { ...ok, title: '   ' }],
    ['a title with a line break', { ...ok, title: 'a\nb' }],
    ['a title of 201 characters', { ...ok, title: 'a'.repeat(201) }],
  ])('refuses %s', (_what, body) => {
    expect(CreateProjectDocBody.safeParse(body).success).toBe(false)
  })

  test('accepts 64 characters and digits first', () => {
    expect(CreateProjectDocBody.safeParse({ ...ok, name: 'a'.repeat(64) }).success).toBe(true)
    expect(CreateProjectDocBody.safeParse({ ...ok, name: '0-start' }).success).toBe(true)
  })

  test('an update needs a title or a name, and nothing else', () => {
    expect(UpdateProjectDocBody.safeParse({}).success).toBe(false)
    expect(UpdateProjectDocBody.safeParse({ title: 'T' }).success).toBe(true)
    expect(UpdateProjectDocBody.safeParse({ name: 'n' }).success).toBe(true)
    expect(UpdateProjectDocBody.safeParse({ name: 'N' }).success).toBe(false)
    expect(UpdateProjectDocBody.safeParse({ kind: 'product' }).success).toBe(false)
  })

  test('the list filters by product or steering only', () => {
    expect(ListProjectDocsQuery.parse({})).toEqual({})
    expect(ListProjectDocsQuery.parse({ kind: 'product' })).toEqual({ kind: 'product' })
    expect(ListProjectDocsQuery.safeParse({ kind: 'design' }).success).toBe(false)
  })

  test('the starter set lists only names of the set', () => {
    expect(StarterSetResult.parse({ created: ['product', 'tech'] })).toEqual({ created: ['product', 'tech'] })
    expect(StarterSetResult.safeParse({ created: ['other'] }).success).toBe(false)
  })

  test('a summary carries front matter fields, never the text', () => {
    const summary = {
      id: '01a2273d-97a2-7000-9e62-0000000000d1',
      projectId: '01a2273d-97a2-7000-9e62-0000000000d2',
      kind: 'steering',
      name: 'tech',
      title: 'Technology',
      revision: 1,
      sizeBytes: 300,
      promptChars: 250,
      frontMatter: { inclusion: 'always', fileMatchPattern: null, description: null, name: null, complex: false },
      lock: 'none',
      createdAt: '2026-12-02T10:00:00.000Z',
      updatedAt: '2026-12-02T10:00:00.000Z',
    }
    expect(ProjectDocumentSummary.safeParse(summary).success).toBe(true)
    expect(ProjectDocumentSummary.safeParse({ ...summary, markdown: '# x' }).success).toBe(false)
  })

  test('the name rule is the spec name rule', () => {
    expect(PROJECT_DOC_NAME_PATTERN.source).toBe('^[a-z0-9][a-z0-9-]{0,63}$')
  })
})

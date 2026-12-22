/**
 * SPC-13 step 1: what a project's documents export to, and the paths an export may write.
 */
import { describe, expect, test } from 'bun:test'
import { createWorkflowState } from '@nexgile/spec-model'
import { ApiError } from '../../../http/errors.ts'
import { layoutOf, LayoutClashError, projectDocumentPath, projectFiles, specFiles, workflowJson, type LayoutDocument, type LayoutSpec } from '../layout.ts'
import { assertExportPath, exportPathAllowed, unsafePathReason } from '../paths.ts'

const ROOTS = { specsRoot: '.nexgile/specs', steeringRoot: '.nexgile/steering' }

const doc = (id: string, kind: LayoutDocument['kind'], markdown: string, name: string | null = null, revision = 3): LayoutDocument => ({ id, kind, name, markdown, revision })

const feature = (over: Partial<LayoutSpec> = {}): LayoutSpec => ({
  id: 'spec-1',
  slug: 'login',
  title: 'Login',
  type: 'feature',
  workflow: { ...createWorkflowState('requirements-first', { now: '2026-12-01T10:00:00.000Z' }), sessionId: 'a-desktop-session' },
  documents: [doc('d-req', 'requirements', '# Requirements\n'), doc('d-des', 'design', '# Design\n'), doc('d-tasks', 'tasks', '# Tasks\n')],
  ...over,
})

describe('the layout', () => {
  test("a feature spec: requirements, design, tasks and workflow.json in <specsRoot>/<slug>/, each with its document and revision", () => {
    expect(specFiles(ROOTS, feature()).map((f) => [f.path, f.documentId, f.revision])).toEqual([
      ['.nexgile/specs/login/requirements.md', 'd-req', 3],
      ['.nexgile/specs/login/design.md', 'd-des', 3],
      ['.nexgile/specs/login/tasks.md', 'd-tasks', 3],
      ['.nexgile/specs/login/workflow.json', null, null],
    ])
  })

  test('a bugfix spec exports bugfix.md, not requirements.md; a kind its type does not have is left out', () => {
    const spec = feature({ type: 'bugfix', slug: 'crash', documents: [doc('d-bug', 'bugfix', '# Bug\n'), doc('d-req', 'requirements', '# stray\n'), doc('d-tasks', 'tasks', '# Tasks\n')] })
    expect(specFiles(ROOTS, spec).map((f) => f.path)).toEqual(['.nexgile/specs/crash/bugfix.md', '.nexgile/specs/crash/tasks.md', '.nexgile/specs/crash/workflow.json'])
  })

  test('DSI-1: its API contracts go to api/<file name>, before workflow.json, whatever the type of the spec', () => {
    const contracts = [doc('d-b', 'contract', 'b: 1\r\n', 'b.yaml'), doc('d-a', 'contract', '\uFEFF{}', 'a.json')]
    const paths = (type: 'feature' | 'bugfix') => specFiles(ROOTS, feature({ type, documents: [doc('d-des', 'design', '# Design\n'), ...contracts] })).map((f) => [f.path.slice('.nexgile/specs/login/'.length), f.content, f.contract ?? false])
    expect(paths('feature').slice(0, 3)).toEqual([['design.md', '# Design\n', false], ['api/a.json', '\uFEFF{}', true], ['api/b.yaml', 'b: 1\r\n', true]])
    expect(paths('bugfix').map(([path]) => path)).toEqual(['design.md', 'api/a.json', 'api/b.yaml', 'workflow.json'])
    expect(layoutOf(ROOTS, [feature({ documents: contracts })], []).map((f) => f.path)).toEqual(['.nexgile/specs/login/api/a.json', '.nexgile/specs/login/api/b.yaml', '.nexgile/specs/login/workflow.json'])
  })

  test("a file's text is the document's Markdown byte for byte", () => {
    const md = '# Requirements\r\n\nÜnïcödé — and a trailing space \n'
    const files = specFiles(ROOTS, feature({ documents: [doc('d', 'requirements', md)] }))
    expect(files[0]!.content).toBe(md)
  })

  test('workflow.json is the stored state without sessionId, two-space JSON and a newline, as the desktop writes it', () => {
    const text = workflowJson(feature().workflow)
    expect(text.endsWith('}\n')).toBe(true)
    const parsed = JSON.parse(text)
    expect(parsed.sessionId).toBeUndefined()
    expect(parsed.flow).toBe('requirements-first')
    expect(text).toBe(`${JSON.stringify(parsed, null, 2)}\n`)
    // a state the parser refuses is written as stored, still without sessionId
    expect(JSON.parse(workflowJson({ odd: true, sessionId: 'x' }))).toEqual({ odd: true })
  })

  test('SSK-1: a skill goes to .nexgile/skills/<name>/SKILL.md whatever the roots, its front matter naming it', () => {
    expect(projectDocumentPath(ROOTS, { kind: 'skill', name: 'write-api-errors' })).toBe('.nexgile/skills/write-api-errors/SKILL.md')
    expect(projectDocumentPath({ steeringRoot: 'docs/steering' }, { kind: 'skill', name: 'x' })).toBe('.nexgile/skills/x/SKILL.md')
    const right = '---\nname: errors\ncategory: design\n---\n\n# Errors\n'
    const files = projectFiles(ROOTS, [doc('k1', 'skill', right, 'errors'), doc('k2', 'skill', right.replace('name: errors', 'name: old'), 'renamed'), doc('s1', 'steering', '# Tech\n', 'tech')])
    expect(files.map((f) => [f.path, f.content])).toEqual([
      ['.nexgile/skills/errors/SKILL.md', right],
      ['.nexgile/skills/renamed/SKILL.md', right.replace('name: errors', 'name: renamed')],
      ['.nexgile/steering/tech.md', '# Tech\n'],
    ])
    expect(layoutOf(ROOTS, [], [doc('k1', 'skill', right, 'errors')]).map((f) => f.path)).toEqual(['.nexgile/skills/errors/SKILL.md'])
    // only SKILL.md of a folder named by the document name rule
    expect(exportPathAllowed('.nexgile/skills/errors/SKILL.md', ROOTS)).toBe(true)
    for (const bad of ['.nexgile/skills/Errors/SKILL.md', '.nexgile/skills/errors/other.md', '.nexgile/skills/errors/scripts/SKILL.md', '.nexgile/skills/SKILL.md', '.nexgile/skills/../x/SKILL.md', '.nexgile/skills/errors/skill.md']) expect(exportPathAllowed(bad, ROOTS)).toBe(false)
  })

  test('DOC-1.3: a feature goes to .nexgile/features/<name>.md whatever the roots, its text as stored; two features never clash with a steering file', () => {
    expect(projectDocumentPath(ROOTS, { kind: 'feature', name: 'checkout' })).toBe('.nexgile/features/checkout.md')
    expect(projectDocumentPath({ steeringRoot: 'docs/steering' }, { kind: 'feature', name: 'checkout' })).toBe('.nexgile/features/checkout.md')
    expect(projectDocumentPath(ROOTS, { kind: 'feature', name: null })).toBeNull()
    const text = '# Checkout 💳 チェックアウト\n\n## Requirements\n\n- Pay by card.\n'
    const files = projectFiles(ROOTS, [doc('f1', 'feature', text, 'checkout'), doc('s1', 'steering', '# Checkout\n', 'checkout')])
    expect(files.map((f) => [f.path, f.content, f.documentId, f.specId])).toEqual([
      ['.nexgile/features/checkout.md', text, 'f1', null],
      ['.nexgile/steering/checkout.md', '# Checkout\n', 's1', null],
    ])
    expect(layoutOf(ROOTS, [], [doc('f1', 'feature', text, 'checkout'), doc('f2', 'feature', '# Search\n', 'search')]).map((f) => f.path)).toEqual(['.nexgile/features/checkout.md', '.nexgile/features/search.md'])
    // only <name>.md right under the folder, the name of the document name rule
    expect(exportPathAllowed('.nexgile/features/checkout.md', ROOTS)).toBe(true)
    expect(exportPathAllowed(`.nexgile/features/${'a'.repeat(64)}.md`, ROOTS)).toBe(true)
    for (const bad of ['.nexgile/features/Checkout.md', '.nexgile/features/checkout.txt', '.nexgile/features/web/checkout.md', '.nexgile/features/.md', '.nexgile/features/../x.md', `.nexgile/features/${'a'.repeat(65)}.md`, '.nexgile/features/-x.md']) expect(exportPathAllowed(bad, ROOTS)).toBe(false)
  })

  test('product and steering documents go to <steeringRoot>/<name>.md, system design documents to design-<name>.md', () => {
    expect(projectDocumentPath(ROOTS, { kind: 'product', name: 'product' })).toBe('.nexgile/steering/product.md')
    expect(projectDocumentPath(ROOTS, { kind: 'steering', name: 'tech' })).toBe('.nexgile/steering/tech.md')
    expect(projectDocumentPath(ROOTS, { kind: 'system_design', name: 'billing' })).toBe('.nexgile/steering/design-billing.md')
    expect(projectDocumentPath(ROOTS, { kind: 'requirements', name: null })).toBeNull()
  })

  test('SPC-09: a system design document goes to its export path, and an export writes only that path', () => {
    expect(projectDocumentPath(ROOTS, { kind: 'system_design', name: 'billing', exportPath: 'docs/design/billing.md' })).toBe('docs/design/billing.md')
    const files = layoutOf(ROOTS, [], [{ ...doc('d', 'system_design', '# Billing\n', 'billing'), exportPath: 'docs/design/billing.md' }])
    expect(files.map((f) => [f.path, f.documentId])).toEqual([['docs/design/billing.md', 'd']])
    // an export path under the specs root is never written, whatever a row holds
    expect(() => layoutOf(ROOTS, [], [{ ...doc('d', 'system_design', '# B\n', 'b'), exportPath: '.nexgile/specs/b.md' }])).toThrow(ApiError)
    expect(() => layoutOf(ROOTS, [], [{ ...doc('d', 'system_design', '# B\n', 'b'), exportPath: '.github/workflows/b.md' }])).toThrow(ApiError)
  })

  test('layoutOf: every file sorted by path, with custom roots', () => {
    const roots = { specsRoot: 'docs/specs', steeringRoot: 'docs/steering' }
    const files = layoutOf(roots, [feature({ slug: 'zeta', id: 'z' }), feature({ slug: 'alpha', id: 'a' })], [doc('p', 'product', '# Product\n', 'product')])
    expect(files.map((f) => f.path)).toEqual([
      'docs/specs/alpha/design.md',
      'docs/specs/alpha/requirements.md',
      'docs/specs/alpha/tasks.md',
      'docs/specs/alpha/workflow.json',
      'docs/specs/zeta/design.md',
      'docs/specs/zeta/requirements.md',
      'docs/specs/zeta/tasks.md',
      'docs/specs/zeta/workflow.json',
      'docs/steering/product.md',
    ])
  })

  test("DSI-4: the project's terms go to <steeringRoot>/glossary.md, without a document; a document of the project at that path is written instead", () => {
    const made = layoutOf(ROOTS, [], [doc('p', 'product', '# Product\n', 'product')], '# Glossary\n')
    expect(made).toEqual([
      { path: '.nexgile/steering/glossary.md', content: '# Glossary\n', documentId: null, specId: null, revision: null, glossary: true },
      { path: '.nexgile/steering/product.md', content: '# Product\n', documentId: 'p', specId: null, revision: 3 },
    ])
    const own = layoutOf(ROOTS, [], [doc('g', 'steering', '# Our words\n', 'glossary')], '# Glossary\n')
    expect(own.map((f) => [f.path, f.content, f.documentId])).toEqual([['.nexgile/steering/glossary.md', '# Our words\n', 'g']])
    expect(layoutOf(ROOTS, [], [], null)).toEqual([])
  })

  test('two documents on one path are a clash naming it', () => {
    const docs = [doc('s', 'steering', '# a\n', 'design-x'), doc('d', 'system_design', '# b\n', 'x')]
    const err = (() => {
      try {
        layoutOf(ROOTS, [], docs)
      } catch (e) {
        return e
      }
    })()
    expect(err).toBeInstanceOf(LayoutClashError)
    expect((err as LayoutClashError).path).toBe('.nexgile/steering/design-x.md')
  })

  test('a root outside the allowed shapes is refused before anything is written', () => {
    expect(() => layoutOf({ specsRoot: '.github/workflows', steeringRoot: '.nexgile/steering' }, [feature()], [])).toThrow(ApiError)
    // RUN-19: GitLab reads .gitlab/ (CI includes, templates, CODEOWNERS)
    expect(() => layoutOf({ specsRoot: '.gitlab/specs', steeringRoot: '.nexgile/steering' }, [feature()], [])).toThrow(ApiError)
    expect(() => layoutOf({ specsRoot: '.nexgile/specs', steeringRoot: '.GitLab/steering' }, [feature()], [{ ...doc('d', 'steering', '# S\n', 's') }])).toThrow(ApiError)
  })
})

describe('the paths an export may write', () => {
  test.each([
    ['.nexgile/specs/login/requirements.md', true],
    ['.nexgile/specs/login/workflow.json', true],
    ['.nexgile/steering/product.md', true],
    ['.nexgile/steering/sub/notes.md', true],
    ['.nexgile/specs/login/api/orders.yaml', true],
    ['.nexgile/specs/login/api/Events-v2.json', true],
    ['.nexgile/specs/login/api/orders.md', false],
    ['.nexgile/specs/login/api/v2/orders.yaml', false],
    ['.nexgile/specs/login/api/..yaml', false],
    ['.nexgile/specs/login/api/.github.yaml', false],
    ['.nexgile/specs/login/orders.yaml', false],
    ['.nexgile/specs/login/other.json', false],
    ['.nexgile/specs/login/nested/tasks.md', false],
    ['.nexgile/specs/Login/tasks.md', false],
    ['.nexgile/steering/product.txt', false],
    ['README.md', false],
    ['.github/workflows/ci.yml', false],
    ['.GitHub/workflows/x.md', false],
    ['.nexgile/specs/../../.github/workflows/x.md', false],
    ['.nexgile/specs/login/.git/config.md', false],
    ['/etc/passwd.md', false],
    ['.nexgile\\specs\\login\\tasks.md', false],
    ['.nexgile/specs/login/ta\u0000sks.md', false],
    ['.nexgile/specs//login/tasks.md', false],
  ])('%s → %p', (path, allowed) => {
    expect(exportPathAllowed(path, ROOTS)).toBe(allowed)
  })

  test('a path longer than 400 characters is refused', () => {
    expect(unsafePathReason(`.nexgile/steering/${'a'.repeat(400)}.md`)).toContain('400')
  })

  test('422 path_not_allowed names the path and the reason', () => {
    try {
      assertExportPath('.github/workflows/x.md', ROOTS)
      throw new Error('not refused')
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError)
      expect((e as ApiError).code).toBe('path_not_allowed')
      expect((e as ApiError).details).toEqual({ path: '.github/workflows/x.md', reason: 'is under .github/' })
    }
  })
})

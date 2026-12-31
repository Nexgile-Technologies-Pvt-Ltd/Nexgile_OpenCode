/**
 * An import's listing and plan (SPC-13 steps 4.1 and 4.2, the pure parts of `import.ts`): what is refused before any
 * blob is read, the limits, which document each file goes to, and what the plan says for each.
 */
import { describe, expect, test } from 'bun:test'
import { glossaryMarkdown } from '@nexgile/spec-model/terms'
import { gitBlobSha, type GitTreeEntry } from '../git-host.ts'
import { approvalsToImport, buildPlan, designNameOf, listRepository, namedPaths, nameOfFolder, newSteeringKind, typeOfFolder, workflowOf, type PlanTargets } from '../import.ts'
import type { ImportTargetDocument, ImportTargetSpec } from '../store.ts'

const ROOTS = { specsRoot: '.nexgile/specs', steeringRoot: '.nexgile/steering' }
const blob = (path: string, text = `${path}\n`, size = Buffer.byteLength(text)): GitTreeEntry => ({ path, mode: '100644', type: 'blob', sha: gitBlobSha(new TextEncoder().encode(text)), size })
const codeOf = (f: () => unknown) => {
  try {
    f()
  } catch (e) {
    return { code: (e as { code: string }).code, details: (e as { details: unknown }).details }
  }
  return null
}

const WORKFLOW = (flow: string, approvals: string[] = []) =>
  JSON.stringify({ version: 1, flow, approvals: Object.fromEntries(approvals.map((p) => [p, { approvedAt: '2026-11-30T10:00:00.000Z' }])), createdAt: '2026-11-30T09:00:00.000Z', updatedAt: '2026-11-30T10:00:00.000Z' }, null, 2) + '\n'

describe('listRepository', () => {
  test('spec folders and steering files; refused before any read: a bad folder name, a 600 KB file, a symlink, a submodule, a stray file', () => {
    const entries: GitTreeEntry[] = [
      blob('README.md'),
      blob('.nexgile/specs/README.md'),
      blob('.nexgile/specs/login/requirements.md'),
      blob('.nexgile/specs/login/tasks.md'),
      blob('.nexgile/specs/login/workflow.json'),
      blob('.nexgile/specs/login/notes.txt'),
      blob('.nexgile/specs/login/old/requirements.md'),
      blob('.nexgile/specs/Bad_Name/requirements.md'),
      blob('.nexgile/specs/Bad_Name/design.md'),
      blob('.nexgile/specs/big/design.md', 'x', 600 * 1024),
      { path: '.nexgile/specs/linked/requirements.md', mode: '120000', type: 'blob', sha: 'a'.repeat(40), size: 20 },
      { path: '.nexgile/specs/vendor', mode: '160000', type: 'commit', sha: 'b'.repeat(40) },
      { path: '.nexgile/specs/login', mode: '040000', type: 'tree', sha: 'c'.repeat(40) },
      blob('.nexgile/steering/tech.md'),
      blob('.nexgile/steering/design-billing.md'),
      blob('.nexgile/steering/Product.md'),
      blob('.nexgile/steering/images/logo.png'),
      blob('.nexgile/steering/notes.txt'),
    ]
    const l = listRepository(entries, ROOTS)
    expect([...l.specs.keys()]).toEqual(['login'])
    expect([...l.specs.get('login')!.keys()].sort()).toEqual(['requirements.md', 'tasks.md', 'workflow.json'])
    expect([...l.steering.keys()].sort()).toEqual(['design-billing', 'tech'])
    expect(l.refused.map((f) => [f.path, f.reason, f.spec])).toEqual([
      ['.nexgile/specs/Bad_Name', 'invalid_name', null],
      ['.nexgile/specs/big/design.md', 'too_large', 'big'],
      ['.nexgile/specs/linked/requirements.md', 'not_a_file', 'linked'],
      ['.nexgile/specs/login/notes.txt', 'unknown_file', 'login'],
      ['.nexgile/specs/login/old/requirements.md', 'unknown_file', 'login'],
      ['.nexgile/specs/vendor', 'not_a_file', null],
      ['.nexgile/steering/Product.md', 'invalid_name', null],
    ].map(([p, r, s]) => [p, r, s]))
    expect(l.refused.every((f) => f.status === 'refused')).toBe(true)
  })

  test('paths keep only those folders and files', () => {
    const entries = [blob('.nexgile/specs/login/requirements.md'), blob('.nexgile/specs/billing/requirements.md'), blob('.nexgile/steering/tech.md')]
    expect([...listRepository(entries, ROOTS, ['.nexgile/specs/billing']).specs.keys()]).toEqual(['billing'])
    const only = listRepository(entries, ROOTS, ['.nexgile/steering/tech.md'])
    expect([only.specs.size, [...only.steering.keys()]]).toEqual([0, ['tech']])
  })

  test('designs with a path of their own: those of the project anywhere, others in a folder of the steering folder or where somebody names them', () => {
    const entries = [
      blob('docs/architecture/gateway.md'),
      blob('docs/architecture/ledger.md'),
      blob('docs/architecture/ledger.puml'),
      blob('docs/guide.md'),
      blob('LEDGER.md'),
      blob('.github/ISSUE_TEMPLATE/design.md'),
      blob('.nexgile/steering/design/payments.md'),
      blob('.nexgile/steering/design/deep/er.md'),
      blob('.nexgile/steering/design/large.md', 'x', 300 * 1024),
      blob('.nexgile/steering/tech.md'),
      blob('.nexgile/steering/plain.md'),
      blob('.nexgile/features/claims.md'),
      blob('.nexgile/features/more/claims.md'),
      blob('.nexgile/knowledge/notes.md'),
      { path: '.nexgile/steering/design/linked.md', mode: '120000', type: 'blob' as const, sha: 'a'.repeat(40), size: 20 },
    ]
    const own = new Set(['docs/architecture/ledger.md', '.nexgile/steering/plain.md', 'docs/gone.md'])
    const designs = (paths?: string[], here = own) => [...listRepository(entries, ROOTS, paths, here).designs.values()].map((f) => [f.path, f.known]).sort()
    expect(designs()).toEqual([['.nexgile/steering/design/deep/er.md', false], ['.nexgile/steering/design/payments.md', false], ['docs/architecture/ledger.md', true]])
    // one right in the steering folder is found there, as every file of it
    expect([...listRepository(entries, ROOTS, undefined, own).steering.keys()].sort()).toEqual(['plain', 'tech'])
    // what may be no document at all is refused by no name, no size and no link
    expect(listRepository(entries, ROOTS, undefined, own).refused).toEqual([])
    expect(designs(['docs'])).toEqual([['docs/architecture/gateway.md', false], ['docs/architecture/ledger.md', true], ['docs/guide.md', false]])
    expect(designs(['docs/architecture/ledger.md'], new Set())).toEqual([['docs/architecture/ledger.md', false]])
    expect(designs(['LEDGER.md', '.github', '.nexgile/knowledge', '.nexgile/features/more'])).toEqual([['LEDGER.md', false]])
    expect(designs(['.nexgile/specs'])).toEqual([])
    // a document of the project is refused with its reason, as anywhere else
    const odd = [blob('docs/a.md', 'x', 600 * 1024), { path: 'docs/b.md', mode: '120000', type: 'blob' as const, sha: 'a'.repeat(40), size: 20 }]
    expect(listRepository(odd, ROOTS, undefined, new Set(['docs/a.md', 'docs/b.md'])).refused.map((f) => [f.path, f.reason])).toEqual([['docs/a.md', 'too_large'], ['docs/b.md', 'not_a_file']])
  })

  test('files that may be no documents never make an import too large: 1,000 of them are read', () => {
    const maybe = Array.from({ length: 8_000 }, (_, i) => blob(`docs/page-${i}.md`))
    expect(listRepository(maybe, ROOTS, ['docs']).designs.size).toBe(1_000)
    const full = Array.from({ length: 4_990 }, (_, i) => blob(`.nexgile/steering/doc-${i}.md`))
    expect(listRepository([...full, ...maybe], ROOTS, ['docs', '.nexgile']).designs.size).toBe(10)
    const large = Array.from({ length: 300 }, (_, i) => blob(`docs/page-${i}.md`, 'x', 250 * 1024))
    const beside = Array.from({ length: 100 }, (_, i) => blob(`.nexgile/steering/doc-${i}.md`, 'x', 500 * 1024))
    expect(listRepository([...beside, ...large], ROOTS, ['docs', '.nexgile']).designs.size).toBe(4)
  })

  test('the folders a person names: with slashes around them, and the root for everything', () => {
    expect(namedPaths(undefined)).toBeUndefined()
    expect(namedPaths(['/docs/architecture/', './docs', ' LEDGER.md ', '.nexgile/specs'])).toEqual(['docs/architecture', 'docs', 'LEDGER.md', '.nexgile/specs'])
    for (const root of ['/', '.', './', '']) expect(namedPaths(['docs', root])).toBeUndefined()
  })

  test('more than 5,000 files, 200 specs or 50 MB: 422 import_too_large naming the limit', () => {
    const files = Array.from({ length: 5001 }, (_, i) => blob(`.nexgile/steering/doc-${i}.md`))
    expect(codeOf(() => listRepository(files, ROOTS))).toEqual({ code: 'import_too_large', details: { limit: 'files_per_import', max: 5000 } })
    const specs = Array.from({ length: 201 }, (_, i) => blob(`.nexgile/specs/s-${i}/requirements.md`))
    expect(codeOf(() => listRepository(specs, ROOTS))).toEqual({ code: 'import_too_large', details: { limit: 'specs_per_import', max: 200 } })
    const big = Array.from({ length: 120 }, (_, i) => blob(`.nexgile/steering/doc-${i}.md`, 'x', 500 * 1024))
    expect(codeOf(() => listRepository(big, ROOTS))).toEqual({ code: 'import_too_large', details: { limit: 'import_text_bytes', max: 50 * 1024 * 1024 } })
    expect(codeOf(() => listRepository(files.slice(0, 5000), ROOTS))).toBeNull()
  })
})

describe('workflow.json', () => {
  test('parsed, absent (undefined) or refused (null)', () => {
    expect(workflowOf(WORKFLOW('bugfix'))?.flow).toBe('bugfix')
    expect(workflowOf(undefined)).toBeUndefined()
    expect(workflowOf('{ not json')).toBeNull()
    expect(workflowOf('{"flow":"nonsense"}')).toBeNull()
  })

  test("a folder's type: the flow, else a bugfix.md makes a bugfix spec", () => {
    expect(typeOfFolder(workflowOf(WORKFLOW('bugfix')), new Map())).toBe('bugfix')
    expect(typeOfFolder(workflowOf(WORKFLOW('design-first')), new Map([['bugfix.md', 1]]))).toBe('feature')
    expect(typeOfFolder(undefined, new Map([['bugfix.md', 1]]))).toBe('bugfix')
    expect(typeOfFolder(undefined, new Map([['requirements.md', 1]]))).toBe('feature')
  })

  test('approvals to import: the phases the repository approved that are not approved here, in flow order', () => {
    const theirs = workflowOf(WORKFLOW('requirements-first', ['design', 'requirements']))!
    expect(approvalsToImport(theirs, null)).toEqual(['requirements', 'design'])
    expect(approvalsToImport(theirs, workflowOf(WORKFLOW('requirements-first', ['requirements'])) ?? null)).toEqual(['design'])
    expect(approvalsToImport(theirs, workflowOf(WORKFLOW('requirements-first', ['requirements', 'design'])) ?? null)).toEqual([])
  })

  test('an approval that was withdrawn here since does not come back from the repository, nor does a later phase', () => {
    const theirs = workflowOf(WORKFLOW('requirements-first', ['requirements', 'design']))!
    const given = theirs.approvals.requirements!.approvedAt
    const [before, after] = [new Date(Date.parse(given) - 1), new Date(Date.parse(given) + 1)]
    expect(approvalsToImport(theirs, null, { requirements: before })).toEqual(['requirements', 'design'])
    for (const at of [new Date(given), after]) expect(approvalsToImport(theirs, null, { requirements: at })).toEqual([])
    expect(approvalsToImport(theirs, null, { design: after })).toEqual(['requirements'])
    // the design alone, without what it rests on, is approved nowhere
    expect(approvalsToImport(workflowOf(WORKFLOW('requirements-first', ['design']))!, null)).toEqual([])
  })

  test("a new steering file's kind: a starter product document's name makes a product document", () => {
    expect([newSteeringKind('problem'), newSteeringKind('tech'), newSteeringKind('team-rules')]).toEqual(['product', 'steering', 'steering'])
  })
})

describe('buildPlan', () => {
  const doc = (id: string, kind: string, markdown: string, extra: Partial<ImportTargetDocument> = {}): ImportTargetDocument => ({ id, specId: 'spec-1', kind, name: null, markdown, revision: 3, lock: 'none', exportPath: null, repositoryId: null, ...extra })
  const spec = (documents: ImportTargetDocument[], extra: Partial<ImportTargetSpec> = {}): ImportTargetSpec => ({ id: 'spec-1', slug: 'login', type: 'feature', workflow: JSON.parse(WORKFLOW('requirements-first')), documents, ...extra })
  const plan = (files: Record<string, string>, targets: Partial<PlanTargets>) => {
    const entries = Object.entries(files).map(([p, t]) => blob(p, t))
    const listing = listRepository(entries, ROOTS)
    return buildPlan(listing, new Map(Object.entries(files)), { specs: new Map(), projectDocs: [], states: new Map(), ...targets })
  }
  const short = (files: ReturnType<typeof plan>) => files.map((f) => [f.path.replace('.nexgile/', ''), f.status, f.reason])

  const DESIGN = '---\nkind: system-design\nscope: service\n---\n\n# Ledger\n\nMoney moves here.\n'

  test('a design with a path of its own: the document exported there, a new one, and no word about any other file', () => {
    const here = doc('d-ledger', 'system_design', DESIGN, { specId: null, name: 'ledger', exportPath: 'docs/architecture/ledger.md', repositoryId: 'r-1' })
    const steering = doc('d-tech', 'steering', '# Tech\n', { specId: null, name: 'tech' })
    const files = { 'docs/architecture/ledger.md': `${DESIGN}\nMore.\n`, 'docs/architecture/tech.md': DESIGN, 'docs/readme.md': '# Read me\n', '.nexgile/steering/design/payments.md': DESIGN, '.nexgile/steering/design/notes.md': '# Notes\n' }
    const planned = (own: string[], targets: Partial<PlanTargets>, paths?: string[]) => {
      const listing = listRepository(Object.entries(files).map(([p, t]) => blob(p, t)), ROOTS, paths, new Set(own))
      return buildPlan(listing, new Map(Object.entries(files)), { specs: new Map(), projectDocs: [here, steering], states: new Map(), repositoryId: 'r-1', ...targets }).map((f) => [f.path, f.status, f.reason, f.documentId])
    }
    const base = new Map([['d-ledger', { documentId: 'd-ledger', path: 'docs/architecture/ledger.md', baseMarkdown: DESIGN, baseBlobSha: 'a'.repeat(40), baseCommitSha: 'b'.repeat(40) }]]) as unknown as PlanTargets['states']
    expect(planned(['docs/architecture/ledger.md'], { states: base })).toEqual([['.nexgile/steering/design/payments.md', 'new', null, null], ['docs/architecture/ledger.md', 'fast_forward', null, 'd-ledger']])
    // a file is a document's by its name in the steering folder only: this one is not the project's `tech`
    expect(planned(['docs/architecture/ledger.md'], { states: base }, ['docs'])).toEqual([['docs/architecture/ledger.md', 'fast_forward', null, 'd-ledger'], ['docs/architecture/tech.md', 'new', null, null]])
    // the same path in another repository of the project is another file
    expect(planned([], { repositoryId: 'r-2' }, ['docs/architecture/ledger.md'])).toEqual([['docs/architecture/ledger.md', 'new', null, null]])
  })

  test('a file whose document was deleted, one over 256 KB, and one that differs by capitals only are refused before anything is applied', () => {
    const long = `# Long\n\n${'A line of text.\n\n'.repeat(20_000)}`
    const files = {
      '.nexgile/steering/design-plain.md': DESIGN,
      '.nexgile/steering/gone.md': '# Gone\n',
      '.nexgile/steering/gone-design.md': DESIGN,
      '.nexgile/steering/big.md': long,
      '.nexgile/steering/design/old.md': DESIGN,
      '.nexgile/steering/design/Bad_Name.md': DESIGN,
      '.nexgile/steering/Design/api.md': DESIGN,
      '.nexgile/steering/design/big.md': `${DESIGN}${long}`,
      '.nexgile/steering/fine.md': '# Fine\n',
      '.nexgile/steering/other.md': '# Other\n',
      '.nexgile/steering/other-design.md': DESIGN,
      '.nexgile/steering/theirs.md': '# Theirs\n',
    }
    // the front matter of `design/big.md` is read although it is too long to be a document
    const listing = listRepository(Object.entries(files).map(([p, t]) => ({ ...blob(p, t), size: undefined })) as GitTreeEntry[], ROOTS)
    const got = buildPlan(listing, new Map(Object.entries(files)), {
      specs: new Map(),
      states: new Map(),
      projectDocs: [doc('d-api', 'system_design', DESIGN, { specId: null, name: 'api', exportPath: '.nexgile/steering/design/api.md' }), doc('d-theirs', 'system_design', DESIGN, { specId: null, name: 'theirs', exportPath: '.nexgile/steering/theirs.md', repositoryId: 'r-2' }), doc('d-big', 'steering', '# Big\n', { specId: null, name: 'big' })],
      reservedDocuments: {
        names: new Set(['gone', 'gone-design']),
        designs: [{ path: '.nexgile/steering/design-plain.md', repositoryId: null }, { path: '.nexgile/steering/Design/old.md', repositoryId: 'r-1' }, { path: '.nexgile/steering/other.md', repositoryId: 'r-2' }, { path: '.nexgile/steering/other-design.md', repositoryId: 'r-2' }],
      },
      repositoryId: 'r-1',
    })
    expect(got.map((f) => [f.path, f.status, f.reason, f.kind])).toEqual([
      ['.nexgile/steering/Design/api.md', 'refused', 'name_taken', 'system_design'],
      ['.nexgile/steering/big.md', 'refused', 'too_large', 'steering'],
      ['.nexgile/steering/design-plain.md', 'refused', 'name_reserved', 'system_design'],
      ['.nexgile/steering/design/Bad_Name.md', 'refused', 'invalid_name', 'system_design'],
      ['.nexgile/steering/design/big.md', 'refused', 'too_large', 'system_design'],
      ['.nexgile/steering/design/old.md', 'refused', 'name_reserved', 'system_design'],
      ['.nexgile/steering/fine.md', 'new', null, 'steering'],
      ['.nexgile/steering/gone-design.md', 'refused', 'name_reserved', 'system_design'],
      ['.nexgile/steering/gone.md', 'refused', 'name_reserved', 'steering'],
      // a product or steering document goes to every repository, a design to its own
      ['.nexgile/steering/other-design.md', 'new', null, 'system_design'],
      ['.nexgile/steering/other.md', 'refused', 'name_reserved', 'steering'],
      ['.nexgile/steering/theirs.md', 'refused', 'name_taken', 'steering'],
    ])
  })

  test('a new spec: each file new, workflow.json with the approvals to import', () => {
    const out = plan({ '.nexgile/specs/login/requirements.md': '# R\n', '.nexgile/specs/login/tasks.md': '# T\n', '.nexgile/specs/login/workflow.json': WORKFLOW('requirements-first', ['requirements']) }, {})
    expect(short(out)).toEqual([
      ['specs/login/requirements.md', 'new', null],
      ['specs/login/tasks.md', 'new', null],
      ['specs/login/workflow.json', 'new', null],
    ])
    expect(out[2]!.approvals).toEqual(['requirements'])
    expect(out.every((f) => f.blobSha && f.documentId === null)).toBe(true)
  })

  test('an existing spec: unchanged, fast_forward against the sync base, conflict without one; an approved document that would change is document_locked', () => {
    const targets = {
      specs: new Map([['login', spec([doc('d-r', 'requirements', '# R\n'), doc('d-d', 'design', '# D here\n', { lock: 'approved' }), doc('d-t', 'tasks', '# T here\n')])]]),
      states: new Map([['d-r', { documentId: 'd-r', path: '.nexgile/specs/login/requirements.md', baseMarkdown: '# R\n', baseBlobSha: 'x', baseCommitSha: 'y' }]]),
    }
    const out = plan({ '.nexgile/specs/login/requirements.md': '# R changed in the repository\n', '.nexgile/specs/login/design.md': '# D there\n', '.nexgile/specs/login/tasks.md': '# T there\n', '.nexgile/specs/login/workflow.json': WORKFLOW('requirements-first') }, targets)
    expect(short(out)).toEqual([
      ['specs/login/design.md', 'refused', 'document_locked'],
      ['specs/login/requirements.md', 'fast_forward', null],
      ['specs/login/tasks.md', 'conflict', null],
      ['specs/login/workflow.json', 'unchanged', null],
    ])
    expect(out[1]).toMatchObject({ documentId: 'd-r', revision: 3, kind: 'requirements', spec: 'login' })
    expect(out[2]!.chunks).toEqual([{ kind: 'conflict', mine: '# T here\n', theirs: '# T there\n', base: null }])
    // a plan's fast_forward keeps no text: apply reads the blob again
    expect(JSON.stringify(out[1])).not.toContain('changed in the repository')
  })

  test("a spec whose type changed, a kind the type does not have, a file that is not UTF-8 or a workflow.json that does not parse are refused", () => {
    const bugfix = plan({ '.nexgile/specs/login/bugfix.md': '# B\n' }, { specs: new Map([['login', spec([doc('d-r', 'requirements', '# R\n')])]]) })
    expect(short(bugfix)).toEqual([['specs/login/bugfix.md', 'refused', 'type_changed']])
    const kinds = plan({ '.nexgile/specs/login/requirements.md': '# R\n', '.nexgile/specs/login/bugfix.md': '# B\n', '.nexgile/specs/login/workflow.json': WORKFLOW('requirements-first') }, {})
    expect(short(kinds)).toEqual([
      ['specs/login/bugfix.md', 'refused', 'unknown_file'],
      ['specs/login/requirements.md', 'new', null],
      ['specs/login/workflow.json', 'new', null],
    ])
    const entries = [blob('.nexgile/specs/login/requirements.md'), blob('.nexgile/specs/login/workflow.json')]
    const bad = buildPlan(listRepository(entries, ROOTS), new Map([['.nexgile/specs/login/requirements.md', null], ['.nexgile/specs/login/workflow.json', '{ nope']]), { specs: new Map(), projectDocs: [], states: new Map() })
    expect(short(bad)).toEqual([
      ['specs/login/requirements.md', 'refused', 'invalid_text'],
      ['specs/login/workflow.json', 'refused', 'invalid_workflow'],
    ])
  })

  test('steering files: an existing document by name, design-<x>.md to system design document x, else a new document', () => {
    const projectDocs = [
      doc('p-tech', 'steering', '---\ninclusion: always\nowner: platform\n---\n# Tech\n', { specId: null, name: 'tech' }),
      doc('p-billing', 'system_design', '# Billing\n', { specId: null, name: 'billing' }),
    ]
    const out = plan({ '.nexgile/steering/tech.md': '---\ninclusion: always\nowner: platform\n---\n# Tech\n', '.nexgile/steering/design-billing.md': '# Billing v2\n', '.nexgile/steering/design-search.md': '# Search\n', '.nexgile/steering/problem.md': '# Problem\n' }, { projectDocs })
    expect(out.map((f) => [f.path.replace('.nexgile/steering/', ''), f.status, f.kind, f.documentId])).toEqual([
      ['design-billing.md', 'conflict', 'system_design', 'p-billing'],
      ['design-search.md', 'new', 'steering', null],
      ['problem.md', 'new', 'product', null],
      ['tech.md', 'unchanged', 'steering', 'p-tech'],
    ])
  })

  test("DSI-4: the glossary.md an export made is left alone; one the team wrote is a steering document, and the project's own document of that name is planned as any", () => {
    const made = glossaryMarkdown([{ id: 't', term: 'customer', meaning: 'Who buys from us.', allowed: [], avoid: ['client'], exceptions: [], codeName: null, language: 'en' }])!
    const path = '.nexgile/steering/glossary.md'
    expect(plan({ [path]: made.replace(/\n/g, '\r\n') }, {})).toEqual([])
    expect(plan({ [path]: '# Glossary\n\nOurs.\n' }, {}).map((f) => [f.path, f.status, f.kind])).toEqual([[path, 'new', 'steering']])
    const own = doc('p-glossary', 'steering', '# Ours\n', { specId: null, name: 'glossary' })
    expect(plan({ [path]: '# Ours\n' }, { projectDocs: [own] }).map((f) => [f.path, f.status, f.documentId])).toEqual([[path, 'unchanged', 'p-glossary']])
  })

  test('SSK-1: skills by folder name: the skill of its sync state, else of its name, else a new skill; a stale name line is not a change of ours; over 256 KB refused; a name a deleted skill holds refused', () => {
    const exported = '---\nname: errors\ndescription: Use it.\ncategory: design\n---\n\n# Errors\n'
    const projectDocs = [
      // renamed from errors-old after its export: its stored text still says the old name
      doc('k-errors', 'skill', exported.replace('name: errors', 'name: errors-old'), { specId: null, name: 'errors' }),
      doc('k-triage', 'skill', '---\nname: triage\n---\n\n# Triage\n', { specId: null, name: 'triage' }),
      doc('p-errors', 'steering', '# Steering errors\n', { specId: null, name: 'errors' }),
    ]
    const states = new Map([['k-errors', { documentId: 'k-errors', path: '.nexgile/skills/errors/SKILL.md', baseMarkdown: exported, baseBlobSha: 'b', baseCommitSha: 'c' }]])
    const changed = exported.replace('Use it.', 'Use it for 4xx.')
    const out = plan(
      {
        '.nexgile/skills/errors/SKILL.md': changed,
        '.nexgile/skills/triage/SKILL.md': '---\nname: triage\n---\n\n# Triage\n',
        '.nexgile/skills/review/SKILL.md': '# Review\n',
        '.nexgile/skills/huge/SKILL.md': `# Huge\n${'x'.repeat(256 * 1024)}`,
        '.nexgile/skills/review/scripts/run.sh': 'echo\n',
        '.nexgile/skills/README.md': '# Skills\n',
        '.nexgile/skills/Bad_Name/SKILL.md': '# Bad\n',
        '.nexgile/skills/deleted/SKILL.md': '# Deleted\n',
      },
      // a skill named `deleted` was deleted here in the last 30 days: applying would fail on its name
      { projectDocs, states, reservedSkillNames: new Set(['deleted']) },
    )
    expect(out.map((f) => [f.path.replace('.nexgile/skills/', ''), f.status, f.reason, f.kind, f.documentId])).toEqual([
      ['Bad_Name/SKILL.md', 'refused', 'invalid_name', 'skill', null],
      ['deleted/SKILL.md', 'refused', 'name_reserved', 'skill', null],
      ['errors/SKILL.md', 'fast_forward', null, 'skill', 'k-errors'],
      ['huge/SKILL.md', 'refused', 'too_large', 'skill', null],
      ['review/SKILL.md', 'new', null, 'skill', null],
      ['triage/SKILL.md', 'unchanged', null, 'skill', 'k-triage'],
    ])
  })

  test('DOC-1.3: features by file name: the feature of its sync state, else of its name, else a new one; over 256 KB, a bad name or a name a deleted feature holds refused; deeper files left alone', () => {
    const exported = '# Checkout\n\n## Requirements\n\n- Pay by card.\n'
    const projectDocs = [
      // renamed from `pay` after its export: its sync state still points at pay.md
      doc('f-checkout', 'feature', exported, { specId: null, name: 'checkout' }),
      doc('f-search', 'feature', '# Search\n', { specId: null, name: 'search' }),
      // a steering document of the same name is not a feature
      doc('p-cart', 'steering', '# Cart\n', { specId: null, name: 'cart' }),
    ]
    const states = new Map([['f-checkout', { documentId: 'f-checkout', path: '.nexgile/features/pay.md', baseMarkdown: exported, baseBlobSha: 'b', baseCommitSha: 'c' }]])
    const out = plan(
      {
        '.nexgile/features/pay.md': exported.replace('Pay by card.', 'Pay by card or saved card.'),
        '.nexgile/features/search.md': '# Search\n',
        '.nexgile/features/cart.md': '# Cart 🛒 カート\n',
        '.nexgile/features/huge.md': `# Huge\n${'x'.repeat(256 * 1024)}`,
        '.nexgile/features/Bad_Name.md': '# Bad\n',
        '.nexgile/features/deleted.md': '# Deleted\n',
        '.nexgile/features/web/checkout.md': '# Nested\n',
        '.nexgile/features/README.txt': 'notes\n',
      },
      { projectDocs, states, reservedFeatureNames: new Set(['deleted']), reservedSkillNames: new Set(['cart']) },
    )
    expect(out.map((f) => [f.path.replace('.nexgile/features/', ''), f.status, f.reason, f.kind, f.documentId])).toEqual([
      ['Bad_Name.md', 'refused', 'invalid_name', 'feature', null],
      ['cart.md', 'new', null, 'feature', null],
      ['deleted.md', 'refused', 'name_reserved', 'feature', null],
      ['huge.md', 'refused', 'too_large', 'feature', null],
      ['pay.md', 'fast_forward', null, 'feature', 'f-checkout'],
      ['search.md', 'unchanged', null, 'feature', 'f-search'],
    ])
    // a file that is not UTF-8
    const l = listRepository([blob('.nexgile/features/odd.md')], ROOTS)
    expect([...l.features.keys()]).toEqual(['odd'])
    expect(buildPlan(l, new Map([['.nexgile/features/odd.md', null]]), { specs: new Map(), projectDocs: [], states: new Map() }).map((f) => [f.status, f.reason, f.kind])).toEqual([['refused', 'invalid_text', 'feature']])
    // `paths` keeps only the files asked for
    expect([...listRepository([blob('.nexgile/features/a.md'), blob('.nexgile/features/b.md')], ROOTS, ['.nexgile/features/b.md']).features.keys()]).toEqual(['b'])
  })

  test('SPC-09: a file goes to the document of its sync state first, then to the system design document exported there', () => {
    const md = '---\ninclusion: manual\nkind: system-design\nscope: service\n---\n# Billing\n'
    const projectDocs = [
      doc('p-billing', 'system_design', md, { specId: null, name: 'billing', exportPath: '.nexgile/steering/design-billing.md', repositoryId: 'repo-1' }),
      doc('p-auth', 'system_design', '# Auth\n', { specId: null, name: 'auth', exportPath: '.nexgile/steering/auth-service.md', repositoryId: null }),
      doc('p-other-repo', 'system_design', '# Other\n', { specId: null, name: 'other', exportPath: '.nexgile/steering/other.md', repositoryId: 'repo-2' }),
      doc('p-tech', 'steering', '# Tech\n', { specId: null, name: 'tech' }),
    ]
    // the desktop rewrote the front matter of design-billing.md without `kind`: its sync state keeps it a system design document
    const rewritten = '---\ninclusion: manual\n---\n# Billing\n'
    const states = new Map([['p-billing', { documentId: 'p-billing', path: '.nexgile/steering/design-billing.md', baseMarkdown: md, baseBlobSha: 'a'.repeat(40), baseCommitSha: 'b'.repeat(40) }]])
    const out = plan(
      { '.nexgile/steering/design-billing.md': rewritten, '.nexgile/steering/auth-service.md': '# Auth\n', '.nexgile/steering/other.md': '# Other\n', '.nexgile/steering/tech.md': '# Tech\n' },
      { projectDocs, states, repositoryId: 'repo-1' },
    )
    expect(out.map((f) => [f.path.replace('.nexgile/steering/', ''), f.status, f.kind, f.documentId, f.note ?? null])).toEqual([
      ['auth-service.md', 'unchanged', 'system_design', 'p-auth', 'kind_from_export'],
      ['design-billing.md', 'fast_forward', 'system_design', 'p-billing', 'kind_from_export'],
      // another repository's system design document is not this file's, and no steering document can go beside it: those go to every repository
      ['other.md', 'refused', 'steering', null, null],
      ['tech.md', 'unchanged', 'steering', 'p-tech', null],
    ])
  })

  test('SPC-09: a new file whose front matter says kind: system-design becomes a system design document', () => {
    const out = plan({ '.nexgile/steering/design-search.md': '---\ninclusion: manual\nkind: system-design\nscope: module\n---\n# Search\n', '.nexgile/steering/notes.md': '---\ninclusion: manual\n---\n# Notes\n' }, {})
    expect(out.map((f) => [f.path.replace('.nexgile/steering/', ''), f.status, f.kind])).toEqual([
      ['design-search.md', 'new', 'system_design'],
      ['notes.md', 'new', 'steering'],
    ])
    expect([designNameOf('design-search'), designNameOf('auth-service'), designNameOf('design-')]).toEqual(['search', 'auth-service', 'design-'])
  })
})

describe('nameOfFolder', () => {
  test("a new spec is named as its document's title says, in any language, and as its folder where the title says something else", () => {
    const named = (slug: string, ...texts: (string | undefined)[]) => nameOfFolder(slug, texts, 200)
    expect(named('late-fees', '# Requirements Document: Late fees\n\n## Introduction\n')).toBe('Late fees')
    expect(named('kasse', '---\nlanguage: de\n---\n\n# Anforderungsdokument: Kasse\r\n')).toBe('Kasse')
    expect(named('wrong-date', undefined, '# Bugfix Requirements Document: Wrong date\n')).toBe('Wrong date')
    // a second spec of that name, a renamed one, a title without a name, and no document
    expect(named('late-fees-2', '# Requirements Document: Late fees\n')).toBe('late-fees-2')
    expect(named('late-fees', '# Requirements Document: Fines\n')).toBe('late-fees')
    expect(named('late-fees', '# Requirements\n\n## Late fees: when\n')).toBe('late-fees')
    expect(named('late-fees')).toBe('late-fees')
    expect(nameOfFolder('late-fees', ['# Requirements Document: Late fees'], 8)).toBe('late-fees')
  })
})

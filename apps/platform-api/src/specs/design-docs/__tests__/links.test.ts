/** SPC-09 step 4: the links read from a document's Markdown, and where each one points in the repository. */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DESIGN_DOC_LIMITS } from '@nexgile/platform-client'
import { newDesignDocMarkdown } from '@nexgile/spec-model/project-docs'
import { CODE_REFERENCE_PATTERN } from '@nexgile/spec-model/code-reference'
import { candidatePaths, linksOfMarkdown, namedTargets, REFERENCE_PATTERN, repositoryFileKey, resolveLink, type FoundLink } from '../links.ts'
import { documentFilePath } from '../store.ts'

const hrefs = (md: string, kind: Parameters<typeof linksOfMarkdown>[1] = 'system_design') => linksOfMarkdown(md, kind).map((l) => l.href)
const link = (href: string): FoundLink => ({ href, referencePath: null })
const BILLING = '.nexgile/steering/design-billing.md'

describe('the links of a document', () => {
  test('inline links of every block and table cell, in order, each once', () => {
    const md = [
      '---',
      'inclusion: manual',
      'kind: system-design',
      'scope: service',
      'link: "[front](front.ts)"',
      '---',
      '',
      '# Billing',
      '',
      'Invoices are made in [invoice.ts](../../src/billing/invoice.ts#L10-L20) and [again](../../src/billing/invoice.ts#L10-L20).',
      '',
      '| Module | Where |',
      '| --- | --- |',
      '| Tax | [tax.ts](../../src/billing/tax.ts) |',
      '| Pipe | [a\\|b](../../src/a.ts) |',
      '',
      '- [ ] 1. Add [refunds](../../src/billing/refunds.ts)',
      '',
      '> See [the overview](design-overview.md).',
      '',
    ].join('\n')
    expect(hrefs(md)).toEqual(['../../src/billing/invoice.ts#L10-L20', '../../src/billing/tax.ts', '../../src/a.ts', '../../src/billing/refunds.ts', 'design-overview.md'])
  })

  test('never inside code spans, code fences (Mermaid too), front matter, raw HTML or reference definitions', () => {
    const md = [
      '# Code',
      '',
      'Not `[code](span.ts)` but [this](kept.ts).',
      '',
      '```mermaid',
      'flowchart LR',
      '  a["[x](fence.ts)"] --> b',
      '```',
      '',
      '<div><a href="html.ts">html</a></div>',
      '',
      '[ref]: definition.ts',
      '',
    ].join('\n')
    expect(hrefs(md)).toEqual(['kept.ts'])
  })

  test('#[[file:…]] and #[[folder:…]] references, kept as written, outside code spans', () => {
    const md = 'Rules in #[[file:docs/rules.md]] and #[[folder:src/billing]]; not `#[[file:code.md]]`.\n'
    expect(linksOfMarkdown(md, 'steering')).toEqual([
      { href: '#[[file:docs/rules.md]]', referencePath: 'docs/rules.md' },
      { href: '#[[folder:src/billing]]', referencePath: 'src/billing' },
    ])
    // the desktop reads the same pattern (packages/shared/src/steering/file-references.ts)
    const shared = readFileSync(join(import.meta.dir, '../../../../../../packages/shared/src/steering/file-references.ts'), 'utf8')
    expect(shared).toContain('STEERING_REFERENCE_PATTERN = CODE_REFERENCE_PATTERN;')
    expect(REFERENCE_PATTERN).toBe(CODE_REFERENCE_PATTERN)
  })

  test('a path with a folder in brackets is read whole (RPO-1)', () => {
    const md = 'The page is #[[file:app/[slug]/page.tsx]], in #[[folder:acme/web//app/[[...slug]]]] (see [#[[file:a.ts]]]).\n'
    expect(linksOfMarkdown(md, 'steering').map((l) => l.referencePath)).toEqual(['app/[slug]/page.tsx', 'acme/web//app/[[...slug]]', 'a.ts'])
  })

  test('unsafe links are stored as written (they are shown as text, never followed)', () => {
    expect(hrefs('[a](javascript:alert(1)) and [b](data:text/html,x)\n')).toEqual(['javascript:alert(1)', 'data:text/html,x'])
  })

  test(`at most ${DESIGN_DOC_LIMITS.linksStored} distinct links; one over ${DESIGN_DOC_LIMITS.hrefChars} characters is left out`, () => {
    const many = Array.from({ length: DESIGN_DOC_LIMITS.linksStored + 5 }, (_, i) => `[f${i}](src/f${i}.ts)`).join('\n\n')
    expect(hrefs(many)).toHaveLength(DESIGN_DOC_LIMITS.linksStored)
    expect(hrefs(`[long](${'a/'.repeat(DESIGN_DOC_LIMITS.hrefChars)}x.ts) [short](x.ts)\n`)).toEqual(['x.ts'])
  })

  test('a document without links costs no parse, and the templates hold none', () => {
    expect(linksOfMarkdown('# Plain\n\nNo links here.\n', 'requirements')).toEqual([])
    for (const scope of ['overview', 'service', 'module'] as const) expect(linksOfMarkdown(newDesignDocMarkdown(scope, 'X'), 'system_design')).toEqual([])
  })
})

describe('where a link points', () => {
  const none = new Map<string, string>()

  test('relative to the document file, as GitHub reads it; a leading / is the repository root', () => {
    expect(resolveLink(link('../../src/billing/invoice.ts'), BILLING, none)).toMatchObject({ kind: 'code', targetPath: 'src/billing/invoice.ts', status: 'unchecked', lineFrom: null })
    expect(resolveLink(link('/src/x.ts'), BILLING, none)).toMatchObject({ targetPath: 'src/x.ts' })
    expect(resolveLink(link('./notes/a.md'), BILLING, none)).toMatchObject({ targetPath: '.nexgile/steering/notes/a.md' })
    expect(resolveLink(link('../../src/a%20b.ts?plain=1'), BILLING, none)).toMatchObject({ targetPath: 'src/a b.ts' })
    expect(resolveLink(link('../../src/billing/'), BILLING, none)).toMatchObject({ targetPath: 'src/billing' })
  })

  test('GitHub line anchors: #L10 and #L10-L20 (either order); other fragments are no lines', () => {
    expect(resolveLink(link('../../a.ts#L10'), BILLING, none)).toMatchObject({ lineFrom: 10, lineTo: null })
    expect(resolveLink(link('../../a.ts#L20-L10'), BILLING, none)).toMatchObject({ lineFrom: 10, lineTo: 20 })
    expect(resolveLink(link('../../a.ts#L0'), BILLING, none)).toMatchObject({ lineFrom: null, lineTo: null })
    expect(resolveLink(link('../../a.md#usage'), BILLING, none)).toMatchObject({ targetPath: 'a.md', lineFrom: null })
  })

  test('a path that climbs above the repository root is outside_repo, with no path to read', () => {
    for (const href of ['../../../../etc/passwd', '../../../x.ts', '..\\..\\x.ts']) {
      expect(resolveLink(link(href), BILLING, none)).toEqual({ href, kind: 'code', targetPath: null, targetDocumentId: null, lineFrom: null, lineTo: null, status: 'outside_repo' })
    }
    for (const p of ['/etc/passwd', '~/secrets', '../x', 'C:\\x']) expect(resolveLink({ href: `#[[file:${p}]]`, referencePath: p }, BILLING, none)?.status).toBe('outside_repo')
    expect(resolveLink({ href: '#[[file:src/a.ts]]', referencePath: 'src/a.ts' }, BILLING, none)).toMatchObject({ kind: 'code', targetPath: 'src/a.ts' })
  })

  test('outside addresses are external and unchecked; places in the same document are no link', () => {
    for (const href of ['https://example.com/x', 'http://x', 'mailto:a@example.com', 'javascript:alert(1)', 'data:text/html,x', '//cdn.example.com/x.js']) {
      expect(resolveLink(link(href), BILLING, none)).toMatchObject({ kind: 'external', targetPath: null, status: 'unchecked' })
    }
    expect(resolveLink(link('#decisions'), BILLING, none)).toBeNull()
    expect(resolveLink(link('?x=1'), BILLING, none)).toBeNull()
    expect(resolveLink(link('../..'), BILLING, none)).toBeNull()
  })

  test("another document's file is a document link (found: it is here)", () => {
    const docs = new Map([[BILLING, 'doc-billing']])
    const design = documentFilePath({ specsRoot: '.nexgile/specs', steeringRoot: '.nexgile/steering' }, { kind: 'design', name: null, specSlug: 'demo', exportPath: null })!
    expect(design).toBe('.nexgile/specs/demo/design.md')
    expect(resolveLink(link('../../steering/design-billing.md'), design, docs)).toMatchObject({ kind: 'document', targetDocumentId: 'doc-billing', status: 'ok', targetPath: BILLING })
    expect(candidatePaths([link('../../steering/design-billing.md'), link('https://x'), link('../../../../../x')], design)).toEqual([BILLING])
  })

  test('the file of each kind of document (SPC-13 layout)', () => {
    const roots = { specsRoot: 'specs', steeringRoot: 'steer' }
    expect(documentFilePath(roots, { kind: 'tasks', name: null, specSlug: 'login', exportPath: null })).toBe('specs/login/tasks.md')
    expect(documentFilePath(roots, { kind: 'contract', name: 'login.openapi.yaml', specSlug: 'login', exportPath: null })).toBe('specs/login/api/login.openapi.yaml')
    expect(documentFilePath(roots, { kind: 'steering', name: 'tech', specSlug: null, exportPath: null })).toBe('steer/tech.md')
    expect(documentFilePath(roots, { kind: 'system_design', name: 'billing', specSlug: null, exportPath: null })).toBe('steer/design-billing.md')
    expect(documentFilePath(roots, { kind: 'system_design', name: 'billing', specSlug: null, exportPath: 'docs/billing.md' })).toBe('docs/billing.md')
    // the two folders that are the same whatever the roots
    expect(documentFilePath(roots, { kind: 'feature', name: 'checkout', specSlug: null, exportPath: null })).toBe('.nexgile/features/checkout.md')
    expect(documentFilePath(roots, { kind: 'skill', name: 'review-design', specSlug: null, exportPath: null })).toBe('.nexgile/skills/review-design/SKILL.md')
  })
})

describe('RPO-1: a reference that names a repository', () => {
  const none = new Map<string, string>()
  const ref = (target: string): FoundLink => ({ href: `#[[file:${target}]]`, referencePath: target })

  test('its path starts at that repository, wherever the document is, and may carry a line anchor', () => {
    expect(resolveLink(ref('acme/api//src/orders.ts'), BILLING, none)).toEqual({
      href: '#[[file:acme/api//src/orders.ts]]',
      kind: 'code',
      repository: 'acme/api',
      targetPath: 'src/orders.ts',
      targetDocumentId: null,
      lineFrom: null,
      lineTo: null,
      status: 'unchecked',
    })
    expect(resolveLink(ref('acme/platform/mobile//lib/pay/'), BILLING, none)).toMatchObject({ repository: 'acme/platform/mobile', targetPath: 'lib/pay' })
    expect(resolveLink(ref('acme/api//src//./orders.ts#L10-L20'), BILLING, none)).toMatchObject({ targetPath: 'src/orders.ts', lineFrom: 10, lineTo: 20 })
  })

  test('a path that leaves the repository is outside it; the repository itself is no link', () => {
    for (const p of ['acme/api//../web/a.ts', 'acme/api///etc/passwd', 'acme/api//~/x', 'acme/api//src\\a.ts']) {
      expect(resolveLink(ref(p), BILLING, none)).toMatchObject({ repository: 'acme/api', targetPath: null, status: 'outside_repo' })
    }
    expect(resolveLink(ref('acme/api//'), BILLING, none)).toBeNull()
  })

  test('without a repository nothing changed: no repository in the answer, two slashes in a path are one', () => {
    const plain = resolveLink(ref('src/a.ts'), BILLING, none)!
    expect(Object.keys(plain)).not.toContain('repository')
    expect(resolveLink(ref('src//a.ts'), BILLING, none)).toMatchObject({ targetPath: 'src/a.ts' })
    expect(Object.keys(resolveLink(link('../../acme/api//src/a.ts'), BILLING, none)!)).not.toContain('repository')
  })

  test('a line anchor is read without a repository too: the lines of that file, not a file with that name', () => {
    expect(resolveLink(ref('src/a.ts#L10'), BILLING, none)).toMatchObject({ targetPath: 'src/a.ts', lineFrom: 10, lineTo: null })
    expect(resolveLink(ref('src/a.ts#L20-L10'), BILLING, none)).toMatchObject({ targetPath: 'src/a.ts', lineFrom: 10, lineTo: 20 })
    expect(resolveLink(ref('docs/c#.md'), BILLING, none)).toMatchObject({ targetPath: 'docs/c#.md', lineFrom: null })
    expect(resolveLink(ref('docs/a.md#usage'), BILLING, none)).toMatchObject({ targetPath: 'docs/a.md#usage', lineFrom: null })
    expect(resolveLink(ref('docs/billing.md#L3'), BILLING, new Map([['docs/billing.md', 'doc-own']]))).toMatchObject({ kind: 'document', targetDocumentId: 'doc-own', lineFrom: 3 })
  })

  test("a document's file is the target only in the repository the link names", () => {
    const docs = new Map([
      ['docs/billing.md', 'doc-own'],
      [repositoryFileKey('Acme/API', 'docs/billing.md'), 'doc-api'],
    ])
    expect(resolveLink(ref('docs/billing.md'), BILLING, docs)).toMatchObject({ kind: 'document', targetDocumentId: 'doc-own' })
    expect(resolveLink(ref('acme/api//docs/billing.md'), BILLING, docs)).toMatchObject({ kind: 'document', targetDocumentId: 'doc-api', repository: 'acme/api', status: 'ok' })
    expect(resolveLink(ref('acme/web//docs/billing.md'), BILLING, docs)).toMatchObject({ kind: 'code', targetDocumentId: null })
  })

  test('the paths the document map answers for: the own repository by path, the others by name, each once', () => {
    const links = [link('../../src/a.ts'), ref('acme/api//src/a.ts'), ref('Acme/Api//src/b.ts'), ref('acme/api//src/a.ts#L3'), ref('acme/web//src/a.ts'), ref('acme/web//../x')]
    expect(candidatePaths(links, BILLING)).toEqual(['src/a.ts'])
    expect(namedTargets(links)).toEqual([
      { repository: 'acme/api', paths: ['src/a.ts', 'src/b.ts'] },
      { repository: 'acme/web', paths: ['src/a.ts'] },
    ])
  })

  test('read from the text like any reference, spaces and a second one in the line included', () => {
    const md = 'Orders in #[[file:acme/api//src/My Orders.ts]] and #[[folder:acme/platform/mobile//lib]]; not `#[[file:acme/api//x.ts]]`.\n'
    expect(linksOfMarkdown(md, 'feature').map((l) => l.referencePath)).toEqual(['acme/api//src/My Orders.ts', 'acme/platform/mobile//lib'])
  })
})

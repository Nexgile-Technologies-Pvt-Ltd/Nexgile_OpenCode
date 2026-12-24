/**
 * BRN-3.2's pure parts: GitHub's comparison as the link checks read it, what it says happened to missing paths, the
 * rewrite of a document's links to moved paths (and the suggestions it plans), and where a link's text is for a
 * comment.
 */
import { describe, expect, test } from 'bun:test'
import { planSuggestions, textBlocks } from '../../agent-jobs/block-diff.ts'
import { COMPARE_MAX_FILES, GitHubRequestError, parseComparison, type CommitComparison } from '../../../modules/git/github/client.ts'
import { linkQuotes, movedDestination, pathChanges, rewriteMovedLinks, type LinkScope } from '../moved-links.ts'

const DOC = '.nexgile/steering/design-billing.md'

function comparison(files: Array<{ path: string; status: string; previousPath?: string }>, truncated = false): CommitComparison {
  return { status: 'ahead', truncated, files: files.map((f) => ({ path: f.path, status: f.status as CommitComparison['files'][number]['status'], previousPath: f.previousPath ?? null })) }
}

function tree(files: string[], folders: string[] = []) {
  const all = new Set(folders)
  for (const f of files) {
    const parts = f.split('/')
    for (let i = 1; i < parts.length; i++) all.add(parts.slice(0, i).join('/'))
  }
  return { files: new Map(files.map((f) => [f, { sha: 'x', size: 1, type: 'blob' as const }])), folders: all }
}

describe('parseComparison', () => {
  test('reads each file with its status and the old path of a rename', () => {
    const out = parseComparison('repos.compare', {
      status: 'ahead',
      files: [
        { filename: 'src/billing/invoices.ts', status: 'renamed', previous_filename: 'src/billing/invoice.ts' },
        { filename: 'src/old.ts', status: 'removed' },
        { filename: 'src/new.ts', status: 'added', previous_filename: 'ignored.ts' },
        { filename: 'src/odd.ts', status: 'something-new' },
        { status: 'added' },
        null,
      ],
    })
    expect(out).toEqual({
      status: 'ahead',
      truncated: false,
      files: [
        { path: 'src/billing/invoices.ts', status: 'renamed', previousPath: 'src/billing/invoice.ts' },
        { path: 'src/old.ts', status: 'removed', previousPath: null },
        { path: 'src/new.ts', status: 'added', previousPath: null },
        { path: 'src/odd.ts', status: 'changed', previousPath: null },
      ],
    })
  })

  test('no files is an empty list; GitHub listing its 300 is truncated; no status is an error', () => {
    expect(parseComparison('repos.compare', { status: 'identical' })).toEqual({ status: 'identical', files: [], truncated: false })
    const many = Array.from({ length: COMPARE_MAX_FILES }, (_, i) => ({ filename: `f${i}.ts`, status: 'modified' }))
    expect(parseComparison('repos.compare', { status: 'ahead', files: many }).truncated).toBe(true)
    expect(() => parseComparison('repos.compare', { files: [] })).toThrow(GitHubRequestError)
    expect(() => parseComparison('repos.compare', null)).toThrow(GitHubRequestError)
  })
})

describe('pathChanges', () => {
  const head = tree(['src/billing/invoices.ts', 'src/payments/a.ts', 'src/payments/b/c.ts', 'src/kept.ts', 'lib/x.ts', 'other/y.ts'])

  test('a renamed file moved; a removed file was deleted; a path still there is left alone', () => {
    const c = comparison([
      { path: 'src/billing/invoices.ts', status: 'renamed', previousPath: 'src/billing/invoice.ts' },
      { path: 'src/gone.ts', status: 'removed' },
      { path: 'src/kept.ts', status: 'modified' },
    ])
    expect(pathChanges(['src/billing/invoice.ts', 'src/gone.ts', 'src/kept.ts', 'src/billing/invoice.ts'], c, head)).toEqual({
      changes: [
        { kind: 'moved', from: 'src/billing/invoice.ts', to: 'src/billing/invoices.ts', folder: false },
        { kind: 'deleted', path: 'src/gone.ts', folder: false },
      ],
      unknown: [],
    })
  })

  test('a folder whose files all went to one folder moved; renamed to several folders, or not listed, is unknown', () => {
    const moved = comparison([
      { path: 'src/payments/a.ts', status: 'renamed', previousPath: 'src/billing/a.ts' },
      { path: 'src/payments/b/c.ts', status: 'renamed', previousPath: 'src/billing/b/c.ts' },
      { path: 'src/billing/d.ts', status: 'removed' },
    ])
    expect(pathChanges(['src/billing'], moved, head).changes).toEqual([]) // the folder is still there (invoices.ts)
    const after = tree(['src/payments/a.ts', 'src/payments/b/c.ts', 'lib/x.ts', 'other/y.ts'])
    expect(pathChanges(['src/billing'], moved, after).changes).toEqual([{ kind: 'moved', from: 'src/billing', to: 'src/payments', folder: true }])
    const split = comparison([
      { path: 'lib/x.ts', status: 'renamed', previousPath: 'src/billing/x.ts' },
      { path: 'other/y.ts', status: 'renamed', previousPath: 'src/billing/y.ts' },
    ])
    expect(pathChanges(['src/billing'], split, after)).toEqual({ changes: [], unknown: ['src/billing'] })
    expect(pathChanges(['src/elsewhere.ts'], comparison([], true), head)).toEqual({ changes: [], unknown: ['src/elsewhere.ts'] })
  })

  test('a folder whose files were only removed was deleted; a rename to a path not in the tree is unknown', () => {
    const c = comparison([
      { path: 'src/legacy/a.ts', status: 'removed' },
      { path: 'src/legacy/b.ts', status: 'removed' },
      { path: 'src/later-gone.ts', status: 'renamed', previousPath: 'src/was.ts' },
      { path: 'src/copy.ts', status: 'copied', previousPath: 'src/source.ts' },
    ])
    expect(pathChanges(['src/legacy', 'src/was.ts', 'src/source.ts', 'src/leg'], c, head)).toEqual({
      changes: [{ kind: 'deleted', path: 'src/legacy', folder: true }],
      unknown: ['src/was.ts', 'src/source.ts', 'src/leg'],
    })
  })
})

describe('movedDestination', () => {
  test('relative stays relative to the document, rooted stays rooted, the anchor and query are kept', () => {
    expect(movedDestination('../../src/billing/invoice.ts#L3-L9', 'src/billing/invoices.ts', DOC)).toBe('../../src/billing/invoices.ts#L3-L9')
    expect(movedDestination('/src/billing/invoice.ts?plain=1', 'src/billing/invoices.ts', DOC)).toBe('/src/billing/invoices.ts?plain=1')
    expect(movedDestination('./notes.md', '.nexgile/steering/notes-2.md', DOC)).toBe('./notes-2.md')
    expect(movedDestination('src/a.ts', 'lib/a.ts', 'README.md')).toBe('lib/a.ts')
    expect(movedDestination('../../src/billing/', 'src/payments', DOC)).toBe('../../src/payments/')
  })

  test('a space, a bracket, a hash or a percent sign in the new path is encoded (kept as is between angle brackets)', () => {
    expect(movedDestination('/src/a.ts', 'src/my file (1)#%.ts', DOC)).toBe('/src/my%20file%20%281%29%23%25.ts')
    expect(movedDestination('/src/a.ts', 'src/my file.ts', DOC, true)).toBe('/src/my file.ts')
  })
})

describe('rewriteMovedLinks', () => {
  const moved = new Map([
    ['src/billing/invoice.ts', 'src/billing/invoices.ts'],
    ['src/billing', 'src/payments'],
  ])
  const markdown = [
    '---',
    'source: ../../src/billing/invoice.ts',
    '---',
    '',
    '# Billing',
    '',
    'Totals are in [`src/billing/invoice.ts`](../../src/billing/invoice.ts#L3 "Invoice") and [invoice.ts](/src/billing/invoice.ts).',
    '',
    'Not this: `[x](../../src/billing/invoice.ts)` nor ![a picture](../../src/billing/invoice.ts), and [the invoice code](<../../src/billing/invoice.ts>).',
    '',
    '```ts',
    '// [code](../../src/billing/invoice.ts)',
    '```',
    '',
    '| Part | Code |',
    '| --- | --- |',
    '| Invoices | [here](../../src/billing/invoice.ts) |',
    '',
    '- The folder [src/billing/](../../src/billing/) and #[[file:src/billing/invoice.ts]] and #[[folder:src/billing]]',
    '- `#[[file:src/billing/invoice.ts]]` stays',
    '',
    'Unrelated [link](../../src/other.ts).',
    '',
  ].join('\n')

  test('rewrites links and references to moved paths, never in code, front matter or an image', () => {
    const out = rewriteMovedLinks(markdown, 'system_design', DOC, moved)
    expect(out.markdown).toBe(
      [
        '---',
        'source: ../../src/billing/invoice.ts',
        '---',
        '',
        '# Billing',
        '',
        'Totals are in [`src/billing/invoices.ts`](../../src/billing/invoices.ts#L3 "Invoice") and [invoices.ts](/src/billing/invoices.ts).',
        '',
        'Not this: `[x](../../src/billing/invoice.ts)` nor ![a picture](../../src/billing/invoice.ts), and [the invoice code](<../../src/billing/invoices.ts>).',
        '',
        '```ts',
        '// [code](../../src/billing/invoice.ts)',
        '```',
        '',
        '| Part | Code |',
        '| --- | --- |',
        '| Invoices | [here](../../src/billing/invoices.ts) |',
        '',
        '- The folder [src/payments/](../../src/payments/) and #[[file:src/billing/invoices.ts]] and #[[folder:src/payments]]',
        '- `#[[file:src/billing/invoice.ts]]` stays',
        '',
        'Unrelated [link](../../src/other.ts).',
        '',
      ].join('\n'),
    )
    // one entry per block that holds text, as SAG-01's textBlocks counts them
    expect(out.moves.length).toBe(textBlocks(markdown, 'system_design').length)
    expect(out.moves.map((m) => [...m].sort())).toEqual([[], [], ['src/billing/invoice.ts'], ['src/billing/invoice.ts'], [], ['src/billing/invoice.ts'], ['src/billing', 'src/billing/invoice.ts'], []])
  })

  test('a reference keeps its line anchor', () => {
    const at = (path: string) => `The totals are in #[[file:${path}#L10-L20]].\n`
    expect(rewriteMovedLinks(at('src/billing/invoice_v1.ts'), 'system_design', DOC, new Map([['src/billing/invoice_v1.ts', 'src/billing/invoice_v2.ts']])).markdown).toBe(at('src/billing/invoice_v2.ts'))
  })

  test('a document with nothing moved comes back unchanged; the plan has one suggestion per changed block', () => {
    expect(rewriteMovedLinks(markdown, 'system_design', DOC, new Map()).markdown).toBe(markdown)
    const out = rewriteMovedLinks(markdown, 'system_design', DOC, moved)
    const plan = planSuggestions({ base: markdown, reply: out.markdown, kind: 'system_design' })
    expect(plan.suggestions.map((s) => [s.hunk.baseFrom, s.hunk.baseTo])).toEqual([
      [2, 4],
      [5, 7],
    ])
    expect(plan.suggestions[0]!.markdown).toContain('[invoices.ts](/src/billing/invoices.ts)')
  })

  test('CRLF line endings and link text with escapes', () => {
    const crlf = 'See [invoice\\_v1.ts](../../src/billing/invoice_v1.ts).\r\n\r\nEnd.\r\n'
    const out = rewriteMovedLinks(crlf, 'system_design', DOC, new Map([['src/billing/invoice_v1.ts', 'src/billing/invoice_v2.ts']]))
    expect(out.markdown).toBe('See [invoice\\_v2.ts](../../src/billing/invoice_v2.ts).\r\n\r\nEnd.\r\n')
  })
})

describe('linkQuotes', () => {
  test('the text of the first link or reference to each path, with the text around it in its block', () => {
    const md = 'Intro.\n\nTotals are in [`invoice.ts`](../../src/gone.ts) and the [same](../../src/gone.ts) again.\n\n- see #[[file:src/old.ts]] here\n- [x](../../src/other.ts)\n'
    const q = linkQuotes(md, 'system_design', DOC, new Set(['src/gone.ts', 'src/old.ts', 'src/none.ts']))
    expect(q.get('src/gone.ts')).toEqual({ exact: 'invoice.ts', prefix: 'Totals are in ', suffix: ' and the same again.' })
    expect(q.get('src/old.ts')).toEqual({ exact: '#[[file:src/old.ts]]', prefix: 'see ', suffix: ' here' })
    expect(q.has('src/none.ts')).toBe(false)
  })

  test('code blocks and code spans are not links', () => {
    const md = '```\n#[[file:src/old.ts]]\n```\n\nA `#[[file:src/old.ts]]` span.\n'
    expect(linkQuotes(md, 'system_design', DOC, new Set(['src/old.ts'])).size).toBe(0)
  })
})

describe('RPO-1: only the links into the repository that moved the file', () => {
  const moved = new Map([['src/orders.ts', 'src/sales/orders.ts']])
  const api: LinkScope = { own: false, names: new Set(['acme/api']) }
  const md = [
    '# Pay by card',
    '',
    'Here: [src/orders.ts](../../src/orders.ts) and #[[file:src/orders.ts]].',
    '',
    'The API: #[[file:acme/api//src/orders.ts#L10-L20]] and #[[file:Acme/API//src/orders.ts]].',
    '',
    'The app: #[[file:acme/mobile//src/orders.ts]]; `#[[file:acme/api//src/orders.ts]]` is code.',
    '',
  ].join('\n')

  test('another repository: links that name it, with the name and the line anchor as written; the rest stay', () => {
    const out = rewriteMovedLinks(md, 'feature', DOC, moved, api)
    expect(out.markdown).toBe(
      md
        .replace('The API: #[[file:acme/api//src/orders.ts#L10-L20]] and #[[file:Acme/API//src/orders.ts]].', 'The API: #[[file:acme/api//src/sales/orders.ts#L10-L20]] and #[[file:Acme/API//src/sales/orders.ts]].'),
    )
    expect(out.moves.flat()).toEqual(['src/orders.ts'])
  })

  test("the document's own repository: links without a name and links that name it", () => {
    expect(rewriteMovedLinks(md, 'feature', DOC, moved).markdown).toBe(md.replace('Here: [src/orders.ts](../../src/orders.ts) and #[[file:src/orders.ts]].', 'Here: [src/sales/orders.ts](../../src/sales/orders.ts) and #[[file:src/sales/orders.ts]].'))
    const own = rewriteMovedLinks(md, 'feature', DOC, moved, { own: true, names: new Set(['acme/mobile']) }).markdown
    expect(own).toContain('#[[file:src/sales/orders.ts]]')
    expect(own).toContain('#[[file:acme/mobile//src/sales/orders.ts]]')
    expect(own).toContain('#[[file:acme/api//src/orders.ts#L10-L20]]')
  })

  test('a comment is put on the link into that repository, not on the same path of another one', () => {
    const q = (scope?: LinkScope) => linkQuotes(md, 'feature', DOC, new Set(['src/orders.ts']), scope).get('src/orders.ts')!.exact
    expect(q()).toBe('src/orders.ts')
    expect(q(api)).toBe('#[[file:acme/api//src/orders.ts#L10-L20]]')
    expect(q({ own: false, names: new Set(['acme/mobile']) })).toBe('#[[file:acme/mobile//src/orders.ts]]')
  })
})

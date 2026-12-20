/**
 * The epic BRN (#615): the code links of a proposed design that are no file or folder of the default branch
 * (proposal-links.ts' `offBranchLinks`), and the note `propose_document`'s answer adds for them. The links are the
 * kinds a real model's runs on a folder of a monorepo wrote: paths from the monorepo's root, paths behind the
 * repository's name, files that are not there, and links that climb out of the repository.
 */
import { describe, expect, test } from 'bun:test'
import { linksOfMarkdown } from '../links.ts'
import { OFF_BRANCH_NAMED, offBranchLinks, offBranchLinksNote } from '../proposal-links.ts'
import { treeOf } from '../tree-cache.ts'

const tree = (paths: readonly string[], truncated = false) =>
  treeOf('repo', 'c'.repeat(40), { entries: paths.map((path) => ({ path, type: 'blob' as const, sha: `sha-${path}`, size: 10, mode: '100644' })), truncated })

const REPO = tree(['README.md', 'package.json', 'src/index.ts', 'src/billing/invoice.ts', 'src/billing/tax.ts', 'src/auth/login.ts', 'scripts/seed.ts'])
/** Where a design named billing-design is written by default (`defaultDesignExportPath`). */
const DOC = '.nexgile/specs/demo/design-billing-design.md'
const off = (markdown: string, t = REPO) => offBranchLinks(linksOfMarkdown(markdown, 'system_design'), DOC, t)

describe('offBranchLinks', () => {
  test('files and folders of the branch are on it, by reference or by a link from the root', () => {
    expect(off('# Billing\n\nThe module is #[[folder:src/billing]]; its main file is #[[file:src/billing/invoice.ts]], next to [tax](/src/billing/tax.ts#L3-L9) and #[[folder:src]].\n')).toEqual([])
  })

  test('the paths of a real run: from a monorepo root, behind the repository name, not there, and out of the repository', () => {
    const md = [
      '# Billing',
      '',
      'Scripts: #[[folder:apps/platform-api/scripts]], the store #[[file:packages/db/src/index.ts]].',
      'The entry point #[[file:octo-org/alpha/src/index.ts]], a helper #[[file:src/billing/rounding.ts]].',
      'Out of it: #[[file:../shared/util.ts]] and [the home](~/notes.md).',
      'On the branch: #[[file:src/auth/login.ts]], and [GitHub](https://github.com/octo-org/alpha) is no code link.',
      '',
    ].join('\n')
    // Markdown links are read before references (links.ts); a relative `~/` link is a folder of the design's own
    expect(off(md)).toEqual(['~/notes.md', 'apps/platform-api/scripts', 'packages/db/src/index.ts', 'octo-org/alpha/src/index.ts', 'src/billing/rounding.ts', '../shared/util.ts'])
  })

  test("a relative link resolves from the design's own file, as the created document's links do", () => {
    // from .nexgile/specs/demo/: four levels up is the root
    expect(off('# B\n\n[invoice](../../../src/billing/invoice.ts) and [tax](src/billing/tax.ts).\n')).toEqual(['src/billing/tax.ts'])
  })

  test('each path once, as written; a link to a heading or to the root is no path', () => {
    expect(off('# B\n\n#[[file:lib/a.ts]], [a](/lib/a.ts), #[[file:lib/a.ts]] again, [top](#billing), [root](/), #[[file:lib/b.ts]].\n')).toEqual(['/lib/a.ts', 'lib/a.ts', 'lib/b.ts'])
  })

  test('a truncated tree does not list every path: only the links out of the repository are named', () => {
    expect(off('# B\n\n#[[file:src/billing/invoice.ts]], #[[file:src/deep/x.ts]], #[[file:../up.ts]].\n', tree(['src/billing/invoice.ts'], true))).toEqual(['../up.ts'])
  })

  test('references in backticks or a code block are no links (the proposal answer names those itself)', () => {
    expect(off('# B\n\nThe module is `#[[folder:apps/x]]`.\n\n```\n#[[file:apps/y.ts]]\n```\n')).toEqual([])
  })
})

describe('offBranchLinksNote', () => {
  test('nothing for no path', () => {
    expect(offBranchLinksNote('octo-org/alpha', [])).toBe('')
  })

  test('one path, in the words the agent acts on', () => {
    expect(offBranchLinksNote('octo-org/alpha', ['apps/platform-api/src'])).toBe(
      " Note: one code link of the design is no file or folder of octo-org/alpha's default branch: `apps/platform-api/src`. A link's path is from the repository's root exactly as your file tools list it in the checkout: not behind the repository's name or the checkout's folder, and not a path a README or another text names from a larger repository. Correct or drop each of them (only paths you have seen), and propose the design again under the same name in this answer, telling the person to create only the later one.",
    )
  })

  test(`at most ${OFF_BRANCH_NAMED} paths are named, then how many more`, () => {
    const paths = Array.from({ length: 11 }, (_, i) => `lib/f${i}.ts`)
    const note = offBranchLinksNote('octo-org/alpha', paths)
    expect(note).toStartWith(" Note: 11 code links of the design are no file or folder of octo-org/alpha's default branch: `lib/f0.ts`, ")
    expect(note).toContain('`lib/f7.ts`, and 3 more. ')
    expect(note).not.toContain('lib/f8.ts')
  })
})

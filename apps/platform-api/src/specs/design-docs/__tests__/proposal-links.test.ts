/**
 * The epic BRN (#615): the code links of a proposed design that are no file or folder of the default branch
 * (proposal-links.ts' `offBranchLinks`), and the note `propose_document`'s answer adds for them. The links are the
 * kinds a real model's runs on a folder of a monorepo wrote: paths from the monorepo's root, paths behind the
 * repository's name, files that are not there, and links that climb out of the repository.
 *
 * RPO-1.2: a project with several repositories: each named one is checked against its own tree, a path that is in
 * another repository is answered with the link to write, and a name that is not connected with the connected ones.
 */
import { describe, expect, test } from 'bun:test'
import { linksOfMarkdown } from '../links.ts'
import { designLinksNote, linkProblemsOf, newUnconnectedNames, OFF_BRANCH_NAMED, offBranchLinks, offBranchLinksNote, unconnectedNote, unconnectedSentence } from '../proposal-links.ts'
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
      " Note: one code link of the design is no file or folder of octo-org/alpha's default branch: `apps/platform-api/src`. A link's path is from the repository's root exactly as your file tools list it in the checkout: not behind the repository's name or the checkout's folder, and not a path a README or another text names from a larger repository. Correct or drop each of them (only paths you have seen), and propose the design again under the same name in this answer: it replaces this one, so say nothing in its text of a correction.",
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

describe('several repositories (RPO-1.2)', () => {
  const NAMES = ['acme/web', 'acme/api', 'group/sub/mobile']
  const TREES = [tree(['src/cart.ts', 'src/shared.ts']), tree(['src/orders.ts', 'src/shared.ts', 'src/pay/card.ts']), tree(['lib/orders.dart', 'src/pay/card.ts'])]
  const problems = async (text: string, trees: Array<ReturnType<typeof tree> | null> = TREES, names = NAMES) => {
    const read: number[] = []
    const out = await linkProblemsOf(linksOfMarkdown(`# Pay\n\n${text}\n`, 'system_design'), DOC, names, async (i) => {
      read.push(i)
      return trees[i] ?? null
    })
    return { out, read, note: designLinksNote(out) }
  }

  test('links into three repositories, each where it says: nothing to say, whatever the letter case of the name', async () => {
    const { out, note } = await problems('#[[file:src/cart.ts]] #[[file:Acme/API//src/orders.ts#L3-L9]] #[[folder:group/sub/mobile//lib]] #[[file:acme/web//src/cart.ts]]')
    expect(out).toEqual({ own: { fullName: 'acme/web', paths: [] }, others: [], elsewhere: [], unconnected: null })
    expect(note).toBe('')
  })

  test('only the repositories a link needs are read', async () => {
    expect((await problems('#[[file:src/cart.ts]]')).read).toEqual([0])
    expect((await problems('#[[file:acme/api//src/orders.ts]]')).read).toEqual([0, 1])
    // a path that is not in the first one is looked for in all
    expect((await problems('#[[file:src/gone.ts]]')).read).toEqual([0, 1, 2])
  })

  test('a wrong name is named with the connected ones', async () => {
    const { out, note } = await problems('#[[file:acme/apii//src/orders.ts]] and #[[file:acme/api//src/orders.ts]] and #[[folder:Acme/Old//src]]')
    expect(out.unconnected).toEqual({ names: ['acme/apii', 'Acme/Old'], connected: NAMES })
    expect(note).toStartWith(' Note: `acme/apii`, `Acme/Old` are no repositories connected to this project (connected: `acme/web`, `acme/api`, `group/sub/mobile`), so nothing checks or counts the links that name them. ')
    expect(note).toEndWith('propose the design again under the same name in this answer: it replaces this one, so say nothing in its text of a correction.')
  })

  test("a named repository's links are checked against its own default branch", async () => {
    const { out, note } = await problems('#[[file:acme/api//src/cart.ts]] #[[file:acme/api//../x.ts]] #[[file:acme/web//src/orders.ts]] #[[file:src/nope.ts]]')
    expect(out.others).toEqual([{ fullName: 'acme/api', paths: ['acme/api//src/cart.ts', 'acme/api//../x.ts'] }])
    // the first repository by its name too
    expect(out.own).toEqual({ fullName: 'acme/web', paths: ['src/nope.ts', 'acme/web//src/orders.ts'] })
    expect(note).toContain("2 code links of the design are no file or folder of acme/api's default branch: `acme/api//src/cart.ts`, `acme/api//../x.ts`.")
    expect(note).toContain("2 code links of the design are no file or folder of acme/web's default branch: `src/nope.ts`, `acme/web//src/orders.ts`.")
    expect(note).toContain('#[[file:<owner>/<name>//<path>]]')
  })

  test('a path without a name that is in one other repository, or behind its name as the checkouts lie, is answered with the link to write', async () => {
    const { out, note } = await problems('#[[file:src/orders.ts]] #[[folder:lib]] #[[file:acme/api/src/pay/card.ts]] #[[file:acme/web/src/cart.ts]] #[[file:src/pay/card.ts]]')
    expect(out.elsewhere).toEqual([
      { path: 'src/orders.ts', repository: 'acme/api', reference: '#[[file:acme/api//src/orders.ts]]' },
      { path: 'lib', repository: 'group/sub/mobile', reference: '#[[folder:group/sub/mobile//lib]]' },
      { path: 'acme/api/src/pay/card.ts', repository: 'acme/api', reference: '#[[file:acme/api//src/pay/card.ts]]' },
    ])
    expect(note).toContain('`src/orders.ts` is in acme/api: write #[[file:acme/api//src/orders.ts]].')
    // in two of them: nothing says which is meant; behind the first one's own name: the note says to leave it out
    expect(out.own!.paths).toEqual(['src/orders.ts', 'lib', 'acme/api/src/pay/card.ts', 'acme/web/src/cart.ts', 'src/pay/card.ts'])
    expect(note).not.toContain('`src/pay/card.ts` is in')
  })

  test('a repository that cannot be read says nothing about its links; the names are told all the same', async () => {
    const { out, note } = await problems('#[[file:acme/api//src/nope.ts]] #[[file:src/nope.ts]] #[[file:acme/old//a.ts]]', [null, null, null])
    expect(out).toEqual({ own: null, others: [], elsewhere: [], unconnected: { names: ['acme/old'], connected: NAMES } })
    expect(note).toStartWith(' Note: `acme/old` is no repository connected to this project')
  })

  test('with one repository, the note is the one it always was; with none, a named link says that none is connected', async () => {
    const one = await problems('#[[file:src/nope.ts]] #[[file:acme/web/src/cart.ts]]', TREES, ['acme/web'])
    expect(one.out.elsewhere).toEqual([])
    expect(one.note).toBe(offBranchLinksNote('acme/web', ['src/nope.ts', 'acme/web/src/cart.ts']))
    expect((await problems('#[[file:src/nope.ts]]', [], [])).note).toBe('')
    expect((await problems('#[[file:acme/api//src/nope.ts]]', [], [])).note).toStartWith(' Note: `acme/api` is no repository connected to this project (none is connected), so nothing checks or counts the links that name it.')
  })

  test('any other document: only the names are told; a name its text holds already may stay in a suggestion', () => {
    const text = 'See #[[file:acme/old//a.ts]] and #[[file:acme/api//b.ts]], not `#[[file:acme/code//c.ts]]`.'
    expect(newUnconnectedNames(text, NAMES)).toEqual({ names: ['acme/old'], connected: NAMES })
    expect(newUnconnectedNames(text, NAMES, 'Before: #[[folder:ACME/old//src]].')).toBeNull()
    expect(newUnconnectedNames('No link: acme/old//a.ts, https://acme/old//x.', NAMES)).toBeNull()
    expect(unconnectedNote(null)).toBe('')
    expect(unconnectedNote(newUnconnectedNames(text, NAMES))).toStartWith(` Note: ${unconnectedSentence({ names: ['acme/old'], connected: NAMES })}`)
  })
})

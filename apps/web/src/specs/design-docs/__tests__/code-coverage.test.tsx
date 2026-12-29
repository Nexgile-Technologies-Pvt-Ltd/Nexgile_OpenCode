/**
 * BRN-2.1 in the web app: the Code coverage panel shows the route's numbers (the agent's `get_code_coverage` reads the
 * same): per repository the counts, the folders and the uncovered ones by name; why a repository was not counted;
 * paused; no repository.
 */
import { describe, expect, test } from 'bun:test'
import { REPOSITORY_SUBMODULE_STATES, type CodeCoverage, type RepositoryCoverage } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { SUBMODULE_REASON_KEYS, SUBMODULE_ROWS } from '../../code/Submodules'
import { codeAreasPath, codeFoldersPath, projectSettingsPath } from '../../paths'
import { CodeCoverageView, COVERAGE_ERROR_KEYS, type NoteActions } from '../CodeCoveragePanel'

const REPO: RepositoryCoverage = {
  repositoryId: '01900000-0000-7000-8000-000000000001',
  fullName: 'acme/shop',
  defaultBranch: 'main',
  commitSha: 'abcdef0123456789abcdef0123456789abcdef01',
  files: 1234,
  covered: 456,
  rootFiles: { files: 2, covered: 1 },
  leftOut: { files: 0, asText: [], groups: [], manyUnknown: false },
  newlyLeftOut: null,
  documents: 3,
  links: 9,
  folders: [
    { path: 'src', depth: 1, files: 1232, covered: 455 },
    { path: 'src/billing', depth: 2, files: 455, covered: 455 },
    { path: 'src/catalog', depth: 2, files: 777, covered: 0 },
  ],
  foldersTruncated: false,
  uncovered: ['src/catalog'],
  uncoveredTruncated: false,
  truncated: false,
  partlyIndexed: null,
  error: null,
}
/** What the page passes for whoever may change the project's settings. */
const NOTE: NoteActions = { href: codeFoldersPath('acme', 'NEX'), areasHref: codeAreasPath('acme', 'NEX'), repositoriesHref: projectSettingsPath('acme', 'NEX', 'repositories'), dismiss: () => Promise.resolve() }
const view = (coverage: Partial<CodeCoverage>, role = { canConnect: false }) =>
  render(<CodeCoverageView orgSlug="acme" projectKey="NEX" note={role.canConnect ? NOTE : null} coverage={{ repositories: [REPO], totals: { files: 1234, covered: 456, documents: 3 }, paused: false, ...coverage }} readLeftOut={() => Promise.reject(new Error('not read in this test'))} />)

describe('the Code coverage panel', () => {
  test("a repository's counts with the percentage rounded down, its folders and the uncovered ones by name", () => {
    const html = view({})
    expect(html).toContain('456 of 1,234 files covered (36%). Documents that cover them: 3.')
    expect(html).toContain('data-coverage-summary="456/1234/3"')
    expect(html).toContain('Counted on main at abcdef0.')
    expect(html).toContain('data-coverage-folder="src/billing" data-coverage-counts="455/455"')
    expect(html).toContain('data-coverage-folder="src/catalog" data-coverage-counts="0/777"')
    expect(html).toContain('Files at the root')
    expect(html).toContain('<caption class="sr-only">Folders of acme/shop, two levels deep, with the files the documents cover</caption>')
    expect(html).toContain('data-coverage-uncovered="src/catalog"')
    // one repository: no line for all of them
    expect(html).not.toContain('data-coverage-totals')
  })

  test('RPO-10: of a release, the branch, tag or commit it names in the place of the default branch, and why one was not counted', () => {
    const five = { ...REPO, release: { type: 'tag' as const, name: 'v5.0.3' } }
    expect(view({ repositories: [five] })).toContain('Counted on v5.0.3 at abcdef0.')
    const none: RepositoryCoverage = { ...REPO, commitSha: null, files: null, covered: null, rootFiles: null, leftOut: null, documents: null, links: 0, folders: [], uncovered: [], error: 'release_without_code' }
    expect(view({ repositories: [none] })).toContain('Not counted: the release names no branch, tag or commit of this repository.')
    expect(view({ repositories: [{ ...none, release: { type: 'branch', name: 'release/5' }, error: 'release_not_found' }] })).toContain('is not in this repository any more')
  })

  test('two repositories: each, and the totals; one that could not be read says why', () => {
    const other: RepositoryCoverage = { ...REPO, repositoryId: '01900000-0000-7000-8000-000000000002', fullName: 'acme/api', commitSha: null, files: null, covered: null, rootFiles: null, leftOut: null, newlyLeftOut: null, documents: null, folders: [], uncovered: [], error: 'rate_limited' }
    const html = view({ repositories: [REPO, other] })
    expect(html).toContain('data-coverage-error="rate_limited"')
    expect(html).toContain('Not counted: GitHub&#x27;s rate limit was reached. Try Refresh later.')
    expect(html).toContain('In all: 456 of 1,234 files covered (36%). Documents that cover them: 3.')
  })

  test('QAL: a project with more repositories than are counted says how many are left, in words and beside the totals', () => {
    expect(view({ repositories: [REPO] })).not.toContain('data-coverage-more-repositories')
    const many = Array.from({ length: 50 }, (_, i) => ({ ...REPO, repositoryId: `01900000-0000-7000-8000-0000000001${String(i).padStart(2, '0')}`, fullName: `acme/repo-${i}` }))
    const html = view({ repositories: many, notCounted: 150 })
    expect(html).toContain('data-coverage-more-repositories="150"')
    expect(textOf(html)).toContain(en('specs.designDocs.coverage.moreRepositories', { count: 150, more: '150', shown: '50' }))
  })

  test('RPO-6: how much of a large repository the code search has, with the folders that come first; the setting for who may change it', () => {
    const areas = [{ folder: 'systems/claims', open: false, files: 12_000, indexed: 12_000 }]
    const part = (partlyIndexed: RepositoryCoverage['partlyIndexed']) => ({ repositories: [{ ...REPO, partlyIndexed }] })
    const reader = view(part({ files: 42_000, total: 90_000, areas }))
    expect(reader).toContain('data-coverage-partly-indexed="42000/90000"')
    expect(reader).toContain('The code search has 42,000 of 90,000 files, chosen by area:')
    expect(reader).toContain('systems/claims</span>: 12,000 files, all indexed')
    expect(reader).toContain('The agent reads the other files by their path.')
    expect(reader).not.toContain('Choose the folders to index first')
    // nobody chose: a reader learns who can, an admin gets the link
    const root = view(part({ files: 20_000, total: 90_000, areas: [] }))
    expect(root).toContain('The code search has 20,000 of 90,000 files: those nearest the root of the repository.')
    expect(root).toContain('An admin of this project can choose the folders that come first.')
    const admin = render(<CodeCoverageView orgSlug="acme" projectKey="NEX" coverage={{ repositories: part({ files: 20_000, total: null, areas: [] }).repositories, totals: { files: 1234, covered: 456, documents: 3 }, paused: false }} readLeftOut={() => Promise.reject(new Error('not read'))} note={NOTE} />)
    expect(admin).toContain('The code search does not have all files. It has 20,000, those nearest the root of the repository.')
    expect(admin).toContain('href="/o/acme/specs/NEX/settings/repositories#code-areas"')
    expect(admin).not.toContain('An admin of this project can choose')
    expect(view({})).not.toContain('code search')
  })

  test('CIX-5: how much is no longer counted, once; the setting and Got it only for who may change it', () => {
    const newly = (folders: number, files: number) => ({ repositories: [{ ...REPO, newlyLeftOut: { folders, files } }] })
    const reader = view(newly(3, 15_000))
    expect(reader).toContain('data-coverage-newly-left-out="3/15000"')
    expect(reader).toContain('3 folders are no longer counted: copied libraries and generated files are not this repository&#x27;s own code, so its figure has changed. An admin of this project can change that in its settings.')
    expect(reader).not.toContain('data-coverage-note-dismiss')
    const admin = render(<CodeCoverageView orgSlug="acme" projectKey="NEX" coverage={{ repositories: [{ ...REPO, newlyLeftOut: { folders: 1, files: 9 } }], totals: { files: 1234, covered: 456, documents: 3 }, paused: false }} readLeftOut={() => Promise.reject(new Error('not read'))} note={NOTE} />)
    expect(admin).toContain('1 folder is no longer counted')
    expect(admin).toContain('href="/o/acme/specs/NEX/settings/repositories#code-folders"')
    expect(admin).toContain('aria-label="Got it: hide the note about acme/shop"')
    // only single files, no whole folder; and nothing at all
    expect(view(newly(0, 12))).toContain('12 files are no longer counted')
    expect(view(newly(0, 1))).toContain('1 file is no longer counted')
    expect(view({})).not.toContain('no longer counted')
  })

  test('every reason has its sentence', () => {
    for (const error of Object.keys(COVERAGE_ERROR_KEYS) as Array<keyof typeof COVERAGE_ERROR_KEYS>) {
      const html = view({ repositories: [{ ...REPO, files: null, covered: null, folders: [], error }] })
      expect(html).toContain(`data-coverage-error="${error}"`)
      expect(html).toContain(error === 'reading_files' ? 'Not counted yet:' : 'Not counted:')
      expect(html).not.toContain('{{')
    }
  })

  test('nothing uncovered, a truncated tree, more folders and uncovered folders than listed', () => {
    expect(view({ repositories: [{ ...REPO, uncovered: [] }] })).toContain('Every folder has at least one covered file.')
    // Files at the root are in no folder: a repository of one file that nothing covers is not covered
    const atRoot = view({ repositories: [{ ...REPO, files: 1, covered: 0, folders: [], uncovered: [], rootFiles: { files: 1, covered: 0 } }] })
    expect(atRoot).not.toContain('Every folder has at least one covered file.')
    expect(atRoot.split('Not covered')[1]).toContain('Files at the root')
    const html = view({ repositories: [{ ...REPO, truncated: true, foldersTruncated: true, uncoveredTruncated: true }] })
    expect(html).toContain('Only part of this repository&#x27;s files was listed')
    expect(html).toContain('Only the first 3 folders are listed, the top-level ones first.')
    expect(html).toContain('and more')
  })

  test('what is not counted, by reason, each row with Show files named after it; the note beside the figure (CIX-1)', () => {
    const leftOut: NonNullable<RepositoryCoverage['leftOut']> = {
      files: 1420,
      asText: [],
      manyUnknown: true,
      groups: [
        { reason: 'unknown_type', label: '.xyz', files: 1300 },
        { reason: 'dependency', label: 'node_modules', files: 100 },
        { reason: 'too_large', label: null, files: 12 },
        { reason: 'unknown_type', label: '', files: 3 },
        { reason: 'project_document', label: null, files: 2 },
        { reason: 'generated', label: '<b>', files: 1 },
        { reason: 'lock_file', label: null, files: 1 },
        { reason: 'binary', label: null, files: 1 },
      ],
    }
    const html = view({ repositories: [{ ...REPO, leftOut }] })
    expect(html).toContain('1,420 files are not counted:')
    expect(html).toContain('1,300 .xyz (unknown type)')
    expect(html).toContain('100 in node_modules (copied or downloaded libraries)')
    expect(html).toContain('12 over the size limit (4 MB for source code, 512 KB for other files)')
    expect(html).toContain('3 without an extension (unknown type)')
    expect(html).toContain('2 of this project&#x27;s own documents')
    // a name from the repository is text
    expect(html).toContain('1 in &lt;b&gt; (generated)')
    expect(html).toContain('aria-label="Show files: 1,300 .xyz (unknown type)"')
    // six rows, then the rest on demand
    expect(html).not.toContain('lock file')
    expect(html).toContain('Show 2 more reasons')
    expect(html).toContain('Many files of this repository are of a type the search cannot read')
    const few = view({ repositories: [{ ...REPO, leftOut: { ...leftOut, manyUnknown: false, files: 1, groups: [leftOut.groups[6]!] } }] })
    expect(few).toContain('1 file is not counted:')
    expect(few).toContain('1 lock file of a package manager')
    expect(few).not.toContain('Many files of this repository')
    expect(few).not.toContain('data-left-out-more')
    // what Oracle encoded is said as that, not as a folder of generated files (CIX-4)
    const encoded = view({ repositories: [{ ...REPO, leftOut: { files: 3, asText: [], manyUnknown: false, groups: [{ reason: 'generated', label: 'wrapped', files: 3 }] } }] })
    expect(encoded).toContain('3 encoded by Oracle (wrapped PL/SQL, not readable)')
    expect(encoded).toContain('aria-label="Show files: 3 encoded by Oracle (wrapped PL/SQL, not readable)"')
    // the configuration of a platform that holds no rule is no folder of a tool and no setting (CIX-7)
    const metadata = view({ repositories: [{ ...REPO, leftOut: { files: 1240, asText: [], manyUnknown: false, groups: [{ reason: 'ignored', label: 'metadata', files: 1240 }] } }] })
    expect(metadata).toContain('1,240 of Salesforce metadata without rules (page layouts, translations, version files)')
    expect(metadata).not.toContain('a tool&#x27;s folder')
    // everything is counted: nothing is said
    expect(view({})).not.toContain('not counted')
  })

  test('files that count but are searched as plain text only are said apart, by type, with Show files (CIX-8)', () => {
    const asText = [
      { label: 'BPMN', files: 2 },
      { label: 'DMN', files: 1 },
    ]
    const both = view({ repositories: [{ ...REPO, leftOut: { files: 1, asText, manyUnknown: false, groups: [{ reason: 'lock_file', label: null, files: 1 }] } }] })
    expect(both).toContain('1 file is not counted:')
    expect(both).toContain('data-read-as-text="3"')
    expect(both).toContain('3 files are searched as plain text only')
    expect(both).toContain('2 BPMN')
    expect(both).toContain('aria-label="Show files: 1 DMN')
    // nothing left out: only that sentence
    const only = view({ repositories: [{ ...REPO, leftOut: { files: 0, asText: asText.slice(1), manyUnknown: false, groups: [] } }] })
    expect(only).not.toContain('not counted')
    expect(only).toContain('1 file is searched as plain text only')
    // and nothing of it without such a file
    expect(view({})).not.toContain('plain text only')
  })

  test('assembler counts and says that what its code does is not read, apart from the damaged files (CIX-6)', () => {
    const asText = [
      { label: 'Assembler', files: 1200 },
      { label: 'BPMN', files: 1 },
    ]
    const html = view({ repositories: [{ ...REPO, leftOut: { files: 0, asText, manyUnknown: false, groups: [] } }] })
    expect(html).toContain('1,200 files are found by the names in them (sections, entries, macros and labels): what their code does is not read')
    expect(html).toContain('aria-label="Show files: 1,200 Assembler')
    expect(html).toContain('1 file is searched as plain text only: it is damaged')
    expect(html.match(/data-read-as-text="\d+"/g)).toEqual(['data-read-as-text="1"', 'data-read-as-text="1200"'])
    const one = view({ repositories: [{ ...REPO, leftOut: { files: 0, asText: [{ label: 'Assembler', files: 1 }], manyUnknown: false, groups: [] } }] })
    expect(one).toContain('1 file is found by the names in it (sections, entries, macros and labels): what its code does is not read')
    expect(one).not.toContain('damaged')
  })

  test('a repository of only .xyz files: 0 files counted, 40 of unknown type; no percentage and no empty panel (CIX-1)', () => {
    const html = view({
      repositories: [{ ...REPO, files: 0, covered: 0, documents: 0, folders: [], uncovered: [], rootFiles: { files: 0, covered: 0 }, leftOut: { files: 40, asText: [], manyUnknown: true, groups: [{ reason: 'unknown_type', label: '.xyz', files: 40 }] } }],
      totals: { files: 0, covered: 0, documents: 0 },
    })
    expect(html).toContain('0 files counted, 40 of unknown type.')
    // no share, so no note about one
    expect(html).not.toContain('Many files of this repository')
    expect(html).toContain('40 .xyz (unknown type)')
    expect(html).not.toContain('%')
    expect(html).not.toContain('data-coverage-folders')
  })

  describe('submodules (RPO-11)', () => {
    const submodules: RepositoryCoverage['submodules'] = [
      { path: 'libs/core', repository: 'acme/core', host: null, state: 'not_connected' },
      { path: 'libs/<b>x', repository: null, host: null, state: 'refused' },
      { path: 'libs/tool', repository: 'other/tool', host: 'git.example.test', state: 'other_host' },
      { path: 'libs/api', repository: 'acme/api', host: null, state: 'read' },
    ]
    const asRole = (role: { canConnect: boolean }, list = submodules) => view({ repositories: [{ ...REPO, submodules: list }] }, role)

    test('each that is not read, with its folder, its repository and why; Connect only for whoever may connect', () => {
      const html = asRole({ canConnect: true })
      expect(html).toContain('data-submodules="3/4"')
      expect(html).toContain('3 submodules are not read. Their code is in other repositories, and nothing here counts it.')
      expect(html).toContain('acme/core is not connected.')
      expect(html).toContain('git.example.test/other/tool is on another Git host.')
      expect(html).toContain('its address in .gitmodules is not a repository that can be connected.')
      expect(html).toContain('1 submodule is read. Its files count in its own repository.')
      // a folder's name is text
      expect(html).toContain('libs/&lt;b&gt;x')
      expect(html).not.toContain('<b>x')
      // Connect stands beside the one that a connection helps, and goes to the setting
      expect(html.match(/aria-label="Connect [^"]*"/g)).toEqual(['aria-label="Connect acme/core"'])
      expect(html).toContain('href="/o/acme/specs/NEX/settings/repositories"')
      expect(html).not.toContain('A project admin can connect')
    })

    test('for everyone else no button, but who can do it; nothing about that when a connection would not help', () => {
      const html = asRole({ canConnect: false })
      expect(html).toContain('acme/core is not connected.')
      expect(html).not.toContain('Connect acme/core')
      expect(html).toContain('A project admin can connect a repository.')
      expect(asRole({ canConnect: false }, submodules!.slice(1))).not.toContain('A project admin can connect')
    })

    test('all read, many, and none', () => {
      const all = asRole({ canConnect: true }, [submodules![3]!])
      expect(all).toContain('data-submodules="0/1"')
      expect(all).not.toContain('not read')
      const many = asRole({ canConnect: true }, Array.from({ length: SUBMODULE_ROWS + 2 }, (_, i) => ({ ...submodules![0]!, path: `libs/m${i}` })))
      expect(many.match(/data-submodule="/g)).toHaveLength(SUBMODULE_ROWS)
      expect(many).toContain('Show 2 more submodules')
      for (const html of [view({}), asRole({ canConnect: true }, [])]) expect(html).not.toContain('data-submodules')
    })

    test('every state has its words', () => {
      const { read: _, ...unread } = Object.fromEntries(REPOSITORY_SUBMODULE_STATES.map((s) => [s, true]))
      expect(Object.keys(SUBMODULE_REASON_KEYS).sort()).toEqual(Object.keys(unread).sort())
      for (const state of Object.keys(SUBMODULE_REASON_KEYS) as Array<keyof typeof SUBMODULE_REASON_KEYS>) {
        const html = asRole({ canConnect: true }, [{ path: 'libs/core', repository: 'acme/core', host: null, state }])
        expect(html).not.toContain('{{')
        expect(html).not.toContain('specs.submodules')
      }
    })
  })

  test('a repository with no code, paused, and no repository', () => {
    expect(view({ repositories: [{ ...REPO, files: 0, covered: 0, folders: [], uncovered: [], rootFiles: { files: 0, covered: 0 } }] })).toContain('This repository has no code files to count.')
    expect(view({ paused: true })).toContain('Code coverage is paused while repository sync is switched off for this organisation.')
    const nothing = { repositories: [], totals: { files: 0, covered: 0, documents: 0 } }
    const none = view(nothing, { canConnect: true })
    expect(none).toContain('No repository is connected to this project')
    expect(none).toContain('href="/o/acme/specs/NEX/settings/repositories"')
    // nobody is sent to settings that they cannot change
    expect(view(nothing)).toContain('No repository is connected to this project')
    expect(view(nothing)).not.toContain('<a ')
  })
})

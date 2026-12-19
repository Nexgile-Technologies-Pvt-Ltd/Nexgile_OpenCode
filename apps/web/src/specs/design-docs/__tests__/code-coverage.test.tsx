/**
 * BRN-2.1 in the web app: the Code coverage panel shows the route's numbers (the agent's `get_code_coverage` reads the
 * same): per repository the counts, the folders and the uncovered ones by name; why a repository was not counted;
 * paused; no repository.
 */
import { describe, expect, test } from 'bun:test'
import type { CodeCoverage, RepositoryCoverage } from '@nexgile/platform-client'
import { render } from '../../__tests__/fixtures'
import { CodeCoverageView, COVERAGE_ERROR_KEYS } from '../CodeCoveragePanel'

const REPO: RepositoryCoverage = {
  repositoryId: '01900000-0000-7000-8000-000000000001',
  fullName: 'acme/shop',
  defaultBranch: 'main',
  commitSha: 'abcdef0123456789abcdef0123456789abcdef01',
  files: 1234,
  covered: 456,
  rootFiles: { files: 2, covered: 1 },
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
  error: null,
}
const view = (coverage: Partial<CodeCoverage>) =>
  render(<CodeCoverageView orgSlug="acme" projectKey="NEX" coverage={{ repositories: [REPO], totals: { files: 1234, covered: 456, documents: 3 }, paused: false, ...coverage }} />)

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

  test('two repositories: each, and the totals; one that could not be read says why', () => {
    const other: RepositoryCoverage = { ...REPO, repositoryId: '01900000-0000-7000-8000-000000000002', fullName: 'acme/api', commitSha: null, files: null, covered: null, rootFiles: null, documents: null, folders: [], uncovered: [], error: 'rate_limited' }
    const html = view({ repositories: [REPO, other] })
    expect(html).toContain('data-coverage-error="rate_limited"')
    expect(html).toContain('Not counted: GitHub&#x27;s rate limit was reached. Try Refresh later.')
    expect(html).toContain('In all: 456 of 1,234 files covered (36%). Documents that cover them: 3.')
  })

  test('every reason has its sentence', () => {
    for (const error of Object.keys(COVERAGE_ERROR_KEYS) as Array<keyof typeof COVERAGE_ERROR_KEYS>) {
      const html = view({ repositories: [{ ...REPO, files: null, covered: null, folders: [], error }] })
      expect(html).toContain(`data-coverage-error="${error}"`)
      expect(html).toContain('Not counted:')
    }
  })

  test('nothing uncovered, a truncated tree, more folders and uncovered folders than listed', () => {
    expect(view({ repositories: [{ ...REPO, uncovered: [] }] })).toContain('Every folder has at least one covered file.')
    const html = view({ repositories: [{ ...REPO, truncated: true, foldersTruncated: true, uncoveredTruncated: true }] })
    expect(html).toContain('GitHub listed only part of this repository&#x27;s files')
    expect(html).toContain('Only the first 3 folders are listed, the top-level ones first.')
    expect(html).toContain('and more')
  })

  test('a repository with no code, paused, and no repository', () => {
    expect(view({ repositories: [{ ...REPO, files: 0, covered: 0, folders: [], uncovered: [], rootFiles: { files: 0, covered: 0 } }] })).toContain('This repository has no files the code index takes.')
    expect(view({ paused: true })).toContain('Code coverage is paused while repository sync is switched off for this organisation.')
    const none = view({ repositories: [], totals: { files: 0, covered: 0, documents: 0 } })
    expect(none).toContain('No repository is connected to this project')
    expect(none).toContain('href="/o/acme/specs/NEX/settings/repositories"')
  })
})

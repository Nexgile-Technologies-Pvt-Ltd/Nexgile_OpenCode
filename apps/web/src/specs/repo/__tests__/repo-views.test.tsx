/**
 * SPC-13 step 6: the repository views. The status line says "In sync with main at abc1234", "Export PR #12 open" and
 * "Repository changed since last sync" with Import, and shows Export and Import only to the people allowed; refusals
 * are read by code and reason (never the English message); the import plan lists every file with its result; a
 * conflicting file's regions show both sides, and its resolution is a side for all, a side per region, or text
 * without conflict markers.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { SPEC_IMPORT_REFUSALS, type SpecImport, type SpecImportFile, type SpecRepoStatus } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { ConflictView } from '../ConflictView'
import { Plan } from '../ImportDialog'
import { choicesKept, exportOutcome, exportRequestKeys, importedCount, importsFrom, planChangesSomething, planCounts, refusalKey, repoProblem, resolutionOf, resolutionsFor, sortedPlan, statusItems, textWith, typedPaths } from '../model'
import { isSynced, RepositoryOptions, takesExports, type RepoChoice } from '../parts'
import { StatusRows } from '../RepoSyncStatus'
import { downloadDocument } from '../index'

const SHA = 'abc1234def5678abc1234def5678abc1234def56'
const noop = () => undefined

function status(overrides: Partial<SpecRepoStatus> = {}): SpecRepoStatus {
  return {
    repositoryId: '00000000-0000-4000-8000-000000000301',
    repository: 'acme-dev/specs-demo',
    provider: 'github',
    defaultBranch: 'main',
    removed: false,
    specsRoot: '.nexgile/specs',
    sync: { ref: 'main', commitSha: SHA, at: '2026-12-03T09:00:00.000Z' },
    documents: 3,
    synced: 3,
    changedHere: 0,
    lastExport: null,
    changedThere: [],
    pendingImport: null,
    ...overrides,
  }
}

function file(overrides: Partial<SpecImportFile> = {}): SpecImportFile {
  return { path: '.nexgile/specs/demo/requirements.md', status: 'unchanged', reason: null, spec: 'demo', kind: 'requirements', documentId: null, revision: null, blobSha: null, chunks: [], approvals: [], ...overrides }
}

const conflict = file({
  path: '.nexgile/specs/demo/requirements.md',
  status: 'conflict',
  chunks: [
    { kind: 'merged', text: '# Requirements\n\n' },
    { kind: 'conflict', mine: 'The shopper pays by card.\n', theirs: 'The shopper pays by card or by bank transfer.\n', base: 'The shopper pays.\n' },
    { kind: 'merged', text: '\nMore.\n' },
    { kind: 'conflict', mine: 'A.\n', theirs: 'B.\n', base: null },
  ],
})

function anImport(files: SpecImportFile[], overrides: Partial<SpecImport> = {}): SpecImport {
  return {
    id: '00000000-0000-4000-8000-000000000401',
    projectId: '00000000-0000-4000-8000-000000000501',
    repositoryId: '00000000-0000-4000-8000-000000000301',
    repository: 'acme-dev/specs-demo',
    ref: 'main',
    commitSha: SHA,
    status: 'previewed',
    files,
    applied: [],
    error: null,
    errorDetails: null,
    createdBy: null,
    createdAt: '2026-12-03T09:00:00.000Z',
    updatedAt: '2026-12-03T09:00:00.000Z',
    ...overrides,
  }
}

describe('the status line', () => {
  test('in sync, with the branch and the short commit', () => {
    expect(statusItems(status())).toEqual([{ kind: 'inSync', ref: 'main', sha: 'abc1234' }])
    expect(en('specs.repo.status.inSync', { ref: 'main', sha: 'abc1234' })).toBe('In sync with main at abc1234')
  })

  test('never synced; documents changed here; the open pull request; changed in the repository with its preview', () => {
    expect(statusItems(status({ sync: null, synced: 0, changedHere: 3 }))).toEqual([{ kind: 'neverSynced' }])
    // nothing will ever be synced with a server that Specs cannot read
    expect(statusItems(status({ provider: 'generic', sync: null, synced: 0, changedHere: 3 }))).toEqual([{ kind: 'notSupported' }])
    // an imported spec has an empty design and task list, which nobody changed: they are only not there yet
    expect(statusItems(status({ synced: 1, changedHere: 2 }))).toEqual([{ kind: 'inSync', ref: 'main', sha: 'abc1234' }, { kind: 'notThere', count: 2 }])
    expect(statusItems(status({ synced: 2, changedHere: 2 })).slice(0, 2)).toEqual([{ kind: 'changedHere', count: 1, sha: 'abc1234' }, { kind: 'notThere', count: 1 }])
    expect(statusItems(status({ changedHere: 2 }))[0]).toEqual({ kind: 'changedHere', count: 2, sha: 'abc1234' })
    const pr = { id: '00000000-0000-4000-8000-000000000601', status: 'opened' as const, baseBranch: 'main', pullRequest: { number: 12, url: 'https://github.test/acme-dev/specs-demo/pull/12' }, error: null, errorDetails: null, at: '2026-12-03T09:00:00.000Z' }
    expect(statusItems(status({ lastExport: pr }))[1]).toEqual({ kind: 'pullRequest', number: 12, url: pr.pullRequest.url })
    const changed = status({ changedThere: ['.nexgile/specs/demo/tasks.md'], pendingImport: { id: '00000000-0000-4000-8000-000000000401', ref: 'main' } })
    expect(statusItems(changed)[1]).toEqual({ kind: 'changedThere', count: 1, importId: '00000000-0000-4000-8000-000000000401' })
    // a refusal for changed files is said once, by the repository item
    expect(statusItems(status({ lastExport: { ...pr, status: 'failed', pullRequest: null, error: 'repository_changed' }, changedThere: ['a'] })).map((i) => i.kind)).toEqual(['inSync', 'changedThere'])
    expect(statusItems(status({ lastExport: { ...pr, status: 'failed', pullRequest: null, error: 'secret_in_export' } }))[1]).toEqual({ kind: 'exportFailed', error: 'secret_in_export', details: null })
    // nothing to merge: no failure
    expect(statusItems(status({ lastExport: { ...pr, status: 'failed', pullRequest: null, error: 'conflict', errorDetails: { reason: 'already_in_repository', branch: 'main' } } })).map((item) => item.kind)).not.toContain('exportFailed')
    expect(statusItems(status({ removed: true, changedHere: 2 }))).toEqual([{ kind: 'removed', provider: 'github' }])
  })

  test('rendered: the pull request links out; Export for editors; Import (and the changed line\'s Import) for admins', () => {
    const pr = { id: '00000000-0000-4000-8000-000000000601', status: 'updated' as const, baseBranch: 'main', pullRequest: { number: 12, url: 'https://github.test/acme-dev/specs-demo/pull/12' }, error: null, errorDetails: null, at: '2026-12-03T09:00:00.000Z' }
    const row = status({ lastExport: pr, changedThere: ['.nexgile/specs/demo/tasks.md'] })
    const admin = render(createElement(StatusRows, { statuses: [row], mayExport: true, mayImport: true, onExport: noop, onImport: noop }))
    expect(textOf(admin)).toContain('acme-dev/specs-demo In sync with main at abc1234 Export PR #12 open Repository changed 1 file since last sync Import Export Import')
    expect(admin).toContain('href="https://github.test/acme-dev/specs-demo/pull/12" target="_blank" rel="noreferrer noopener"')
    expect(admin).toContain('data-repo-status-import=""')
    const editor = render(createElement(StatusRows, { statuses: [row], mayExport: true, mayImport: false, onExport: noop, onImport: noop }))
    expect(editor).toContain('data-repo-export="acme-dev/specs-demo"')
    expect(editor).not.toContain('data-repo-import=')
    expect(editor).not.toContain('data-repo-status-import')
    const viewer = render(createElement(StatusRows, { statuses: [row], mayExport: false, mayImport: false, onExport: noop, onImport: noop }))
    expect(viewer).not.toContain('data-repo-export=')
    expect(textOf(viewer)).toContain('Export PR #12 open')
    // a repository gone from GitHub offers nothing
    const gone = render(createElement(StatusRows, { statuses: [status({ removed: true })], mayExport: true, mayImport: true, onExport: noop, onImport: noop }))
    expect(textOf(gone)).toBe('acme-dev/specs-demo Removed from GitHub')
  })

  test("RUN-19, a GitLab project: its merge request as !N, Import as for GitHub (RPO-2.2), and gone from the GitLab connection", () => {
    const mr = { id: '00000000-0000-4000-8000-000000000602', status: 'opened' as const, baseBranch: 'main', pullRequest: { number: 4, url: 'https://gitlab.example.com/acme/platform/specs/-/merge_requests/4' }, error: null, errorDetails: null, at: '2026-12-04T09:00:00.000Z' }
    const row = status({ repository: 'acme/platform/specs', provider: 'gitlab', lastExport: mr, changedThere: ['.nexgile/specs/demo/tasks.md'] })
    const admin = render(createElement(StatusRows, { statuses: [row], mayExport: true, mayImport: true, onExport: noop, onImport: noop }))
    expect(textOf(admin)).toBe('acme/platform/specs In sync with main at abc1234 Export MR !4 open Repository changed 1 file since last sync Import Export Import')
    expect(admin).toContain('href="https://gitlab.example.com/acme/platform/specs/-/merge_requests/4"')
    expect(admin).toContain('data-repo-export="acme/platform/specs"')
    expect(admin).toContain('data-repo-import="acme/platform/specs"')
    expect(admin).toContain('data-repo-status-import=""')
    const gone = render(createElement(StatusRows, { statuses: [status({ repository: 'acme/specs', provider: 'gitlab', removed: true })], mayExport: true, mayImport: true, onExport: noop, onImport: noop }))
    expect(textOf(gone)).toBe('acme/specs Removed from the GitLab connection')
    expect([importsFrom('github'), importsFrom('gitlab'), importsFrom('azure_devops'), importsFrom('bitbucket'), importsFrom('generic'), importsFrom(undefined)]).toEqual([true, true, true, true, false, true])
  })

  test('a plain Git server, which Specs neither reads nor writes: no Export and no Import, and its line in the dialogs says why it cannot be chosen', () => {
    const plain = render(createElement(StatusRows, { statuses: [status({ repository: 'tools/label', provider: 'generic' })], mayExport: true, mayImport: true, onExport: noop, onImport: noop }))
    expect(plain).not.toContain('data-repo-export')
    expect(plain).not.toContain('data-repo-import')
    const choice = (fullName: string, provider: RepoChoice['provider'], removed = false): RepoChoice => ({ id: fullName, fullName, provider, removed, defaultBranch: 'main' })
    const all = [choice('tools/label', 'generic'), choice('lab/hotel', 'gitlab'), choice('lab/old', 'gitlab', true)]
    expect(all.map(isSynced)).toEqual([false, true, false])
    expect(render(createElement('select', null, createElement(RepositoryOptions, { repositories: all }))).match(/<option[^>]*>[^<]*/g)).toEqual([
      '<option value="tools/label" disabled="">tools/label (Specs does not work with this Git server)',
      '<option value="lab/hotel">lab/hotel',
      '<option value="lab/old" disabled="">lab/old (no longer in its Git connection)',
    ])
  })

  test('an archived repository: said beside how it stands, imported from and not exported to; the export list says why it cannot be chosen', () => {
    const html = render(createElement(StatusRows, { statuses: [status({ archived: true, changedThere: ['.nexgile/specs/demo/tasks.md'] })], mayExport: true, mayImport: true, onExport: noop, onImport: noop }))
    expect(textOf(html)).toBe('acme-dev/specs-demo In sync with main at abc1234 Archived on its Git host: nothing can be exported to it Repository changed 1 file since last sync Import Import')
    expect(html).not.toContain('data-repo-export=')
    expect(statusItems(status({ archived: true, removed: true }))).toEqual([{ kind: 'removed', provider: 'github' }])
    const old: RepoChoice = { id: 'lab/old', fullName: 'lab/old', provider: 'gitlab', removed: false, archived: true, defaultBranch: 'main' }
    expect([isSynced(old), takesExports(old), takesExports({ ...old, archived: undefined }), takesExports({ ...old, archived: undefined, removed: true })]).toEqual([true, false, true, false])
    const list = (forExport?: boolean) => render(createElement('select', null, createElement(RepositoryOptions, { repositories: [old], forExport }))).match(/<option[^>]*>[^<]*/g)
    expect(list(true)).toEqual(['<option value="lab/old" disabled="">lab/old (archived, it can only be read)'])
    expect(list()).toEqual(['<option value="lab/old">lab/old'])
    expect(repoProblem({ status: 409, code: 'conflict', message: 'English never shown', details: { reason: 'repository_archived', provider: 'github' } }).key).toBe('specs.repo.errors.repositoryArchived')
  })

  test('an export behind a relay that was refused says what the relay does not let through, in words of its own', () => {
    for (const [reason, says] of [['relay_read_only', 'lets nobody push'], ['relay_credential_refused', 'refused the password'], ['relay_not_listed', 'no longer lists'], ['relay_unavailable', 'is not connected']] as const) {
      const { key, values } = repoProblem({ code: reason === 'relay_unavailable' ? 'unavailable' : 'conflict', details: { reason } })
      expect(en(key, values)).toContain(says)
    }
  })

  test('why the last export failed: with what the refusal was about, not only its code', () => {
    const failed = (error: string, errorDetails: Record<string, unknown>) => textOf(render(createElement(StatusRows, {
      statuses: [status({ repository: 'lab/hotel', provider: 'gitlab', sync: null, synced: 0, lastExport: { id: '00000000-0000-4000-8000-000000000605', status: 'failed', baseBranch: 'main', pullRequest: null, error, errorDetails, at: '2026-12-04T09:00:00.000Z' } })],
      mayExport: false, mayImport: false, onExport: noop, onImport: noop,
    })))
    expect(failed('not_found', { reason: 'base_branch_not_found', branch: 'main' })).toBe('lab/hotel Not synced yet Last export failed: The branch main does not exist in the repository. Pick another base branch.')
    expect(failed('conflict', { reason: 'relay_read_only', step: 'checked' })).toContain('lets nobody push to the repository')
  })

  test('RPO-3.2, an Azure DevOps repository: its pull request as !N, Import, and gone from the connection', () => {
    const url = 'https://dev.azure.com/contoso/Fabrikam%20Fiber/_git/Web%20Shop/pullrequest/9'
    const row = status({ repository: 'contoso/Fabrikam Fiber/Web Shop', provider: 'azure_devops', lastExport: { id: '00000000-0000-4000-8000-000000000603', status: 'opened', baseBranch: 'main', pullRequest: { number: 9, url }, error: null, errorDetails: null, at: '2026-12-04T09:00:00.000Z' }, changedThere: ['.nexgile/specs/demo/tasks.md'] })
    const admin = render(createElement(StatusRows, { statuses: [row], mayExport: true, mayImport: true, onExport: noop, onImport: noop }))
    expect(textOf(admin)).toBe('contoso/Fabrikam Fiber/Web Shop In sync with main at abc1234 Export PR !9 open Repository changed 1 file since last sync Import Export Import')
    expect(admin).toContain(`href="${url}"`)
    const gone = render(createElement(StatusRows, { statuses: [status({ repository: 'contoso/Fabrikam/shop', provider: 'azure_devops', removed: true })], mayExport: true, mayImport: true, onExport: noop, onImport: noop }))
    expect(textOf(gone)).toBe('contoso/Fabrikam/shop Removed from the Azure DevOps connection')
  })

  test('RPO-4, a Bitbucket repository: its pull request as #N, Import, and gone from the connection', () => {
    const url = 'https://bitbucket.org/contoso/web/pull-requests/9'
    const row = status({ repository: 'contoso/web', provider: 'bitbucket', lastExport: { id: '00000000-0000-4000-8000-000000000604', status: 'opened', baseBranch: 'main', pullRequest: { number: 9, url }, error: null, errorDetails: null, at: '2026-12-04T09:00:00.000Z' }, changedThere: ['.nexgile/specs/demo/tasks.md'] })
    const admin = render(createElement(StatusRows, { statuses: [row], mayExport: true, mayImport: true, onExport: noop, onImport: noop }))
    expect(textOf(admin)).toBe('contoso/web In sync with main at abc1234 Export PR #9 open Repository changed 1 file since last sync Import Export Import')
    expect(admin).toContain(`href="${url}"`)
    const gone = render(createElement(StatusRows, { statuses: [status({ repository: 'contoso/web', provider: 'bitbucket', removed: true })], mayExport: true, mayImport: true, onExport: noop, onImport: noop }))
    expect(textOf(gone)).toBe('contoso/web Removed from the Bitbucket connection')
  })

  test("RUN-19: an export's request in words by its address: a merge request on GitLab (also under a sub-path), else a pull request", () => {
    const say = (url: string, n: number) => Object.values(exportRequestKeys(url)).map((k) => en(k, { number: n }))
    expect(say('https://gitlab.example.com/acme/platform/specs/-/merge_requests/7', 7)).toEqual(['Merge request !7 is open.', 'Merge request !7 is updated with a new commit.', 'Open merge request !7', 'Export MR !7 open'])
    expect(exportRequestKeys('https://git.example.com/gitlab/acme/specs/-/merge_requests/7').open).toBe('specs.repo.export.openMergeRequest')
    expect(say('https://github.com/acme-dev/specs-demo/pull/7', 7)).toEqual(['Pull request #7 is open.', 'Pull request #7 is updated with a new commit.', 'Open pull request #7', 'Export PR #7 open'])
    expect(exportRequestKeys('https://gitlab.example.com/acme/specs/-/merge_requests/x').opened).toBe('specs.repo.export.opened')
    // RPO-3.2: Azure DevOps, whose #12 is a work item
    expect(say('https://dev.azure.com/contoso/Shop/_git/web/pullrequest/7', 7)).toEqual(['Pull request !7 is open.', 'Pull request !7 is updated with a new commit.', 'Open pull request !7', 'Export PR !7 open'])
  })

  test("a document downloads as SPC-01's Markdown file, under the name the server gives it; a refusal goes to the page's bar, and no file is saved", async () => {
    const asked: unknown[] = []
    const saves: Array<[string, string]> = []
    const from = (answer: () => Promise<Response>) => ({ download: (async (id: string, input: unknown) => (asked.push([id, input]), answer())) as never })
    const save = async (client: Parameters<typeof downloadDocument>[1]) => {
      const files: Array<[Blob, string]> = []
      await downloadDocument({ orgId: 'o 1', documentId: 'd' }, client, (blob, name) => void files.push([blob, name]))
      for (const [blob, name] of files) saves.push([await blob.text(), name])
    }
    await save(from(async () => new Response('# Cart\n', { headers: { 'content-disposition': `attachment; filename="__-design.md"; filename*=UTF-8''${encodeURIComponent('登录-design.md')}` } })))
    expect(asked).toEqual([['specs.document.markdown', { params: { orgId: 'o 1', documentId: 'd' }, query: { download: '1' } }]])
    expect(saves).toEqual([['# Cart\n', '登录-design.md']])
    const refusal = Object.assign(new Error('Try again.'), { code: 'unavailable', status: 503 })
    await expect(save(from(() => Promise.reject(refusal)))).rejects.toBe(refusal)
    // the answer breaks off in the middle: no half file
    const half = new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('# Ca')), pull: (c) => c.error(new TypeError('network error')) }))
    await expect(save(from(async () => half))).rejects.toMatchObject({ code: 'network' })
    // what the session says itself is not said twice
    await save(from(() => Promise.reject(Object.assign(new Error('x'), { code: 'unauthenticated', status: 401 }))))
    expect(saves).toHaveLength(1)
  })
})

describe('refusals', () => {
  const err = (code: string, details: Record<string, unknown> = {}, status = 409) => ({ status, code, message: 'English never shown', details })

  test('repository_changed names the files and offers import first or overwrite', () => {
    const p = repoProblem(err('repository_changed', { paths: ['.nexgile/specs/demo/tasks.md', 42], choices: ['import_first', 'overwrite'] }))
    expect(p).toEqual({ key: 'specs.repo.errors.repositoryChanged', values: { count: 1 }, paths: ['.nexgile/specs/demo/tasks.md'], changedInRepository: true })
  })

  test('a branch that no repository can have is named as such, not as text with control characters', () => {
    const refused = (path: string) => repoProblem({ code: 'validation_failed', status: 400, details: [{ path, message: 'is not a branch name Git accepts' }] })
    expect(refused('body.baseBranch').key).toBe('specs.repo.errors.invalidBranch')
    expect(refused('ref').key).toBe('specs.repo.errors.invalidBranch')
    expect(refused('body.title').key).not.toBe('specs.repo.errors.invalidBranch')
  })

  test('the secret names the file and line, never the value; who is exporting; an import being applied', () => {
    expect(repoProblem(err('secret_in_export', { path: 'a/tasks.md', line: 4, kind: 'an AWS key' }, 422))).toEqual({ key: 'specs.repo.errors.secretInExportLine', values: { path: 'a/tasks.md', line: 4 } })
    expect(en('specs.repo.errors.secretInExportLine', { path: 'a/tasks.md', line: 4 })).toBe('a/tasks.md looks like it holds a password, key or token on line 4. Remove it, then export again.')
    expect(repoProblem(err('export_running', { startedBy: { userId: 'u', name: 'Dana' } }))).toEqual({ key: 'specs.repo.errors.exportRunningBy', values: { name: 'Dana' }, retryable: true })
    expect(repoProblem(err('export_running', { reason: 'import_running', startedBy: null })).key).toBe('specs.repo.errors.importRunning')
  })

  test('GitHub\'s and the installation\'s reasons; a branch that does not exist; the hourly limit; anything else as SPC-16 says it', () => {
    // somebody wrote in a document since the preview: applying again could never work, so the dialog previews again
    const paths = ['.nexgile/specs/demo/design.md']
    const again = { key: 'specs.repo.errors.changedSincePreview', paths, previewAgain: true }
    expect(repoProblem(err('stale_revision', { paths, revision: 4 }))).toEqual(again)
    expect(repoProblem(err('unresolved_conflicts', { paths, reason: 'changed' }, 422))).toEqual(again)
    expect(en(again.key)).toContain('Preview again')
    // while somebody was writing in it, applying again carries on; and a conflict nobody resolved is to be resolved
    expect(repoProblem(err('stale_revision', { paths })).previewAgain).toBeUndefined()
    expect(repoProblem(err('unresolved_conflicts', { paths, reason: 'missing' }, 422))).toEqual({ key: 'specs.repo.errors.unresolvedConflicts', paths })
    expect(repoProblem(err('conflict', { reason: 'installation_removed' })).key).toBe('specs.repo.errors.installationRemoved')
    expect(repoProblem(err('unavailable', { reason: 'github_unavailable' }, 503))).toEqual({ key: 'specs.repo.errors.githubUnavailable', retryable: true })
    expect(repoProblem(err('not_found', { reason: 'base_branch_not_found', branch: 'dev' }, 404))).toEqual({ key: 'specs.repo.errors.baseBranchNotFound', values: { branch: 'dev' } })
    // a new repository has no commit, and so no other branch to pick
    expect(repoProblem(err('not_found', { reason: 'base_branch_not_found', branch: 'main', isDefault: true }, 404))).toEqual({ key: 'specs.repo.errors.noDefaultBranch', values: { branch: 'main' } })
    expect(repoProblem(err('not_found', { reason: 'ref_not_found', ref: 'main', isDefault: true }, 404))).toEqual({ key: 'specs.repo.errors.noDefaultRef', values: { ref: 'main' } })
    expect(repoProblem({ status: 429, code: 'rate_limited', retryAfterSeconds: 600, details: {} })).toEqual({ key: 'specs.repo.errors.rateLimited', values: { minutes: 10 }, retryable: true })
    expect(repoProblem(err('forbidden', {}, 403)).key).toBe('specs.project.errors.forbidden')
  })

  test('a branch name or a folder that is not one says so, and not that control characters are in it; an export with nothing new says that', () => {
    const invalid = (path: string) => repoProblem({ status: 422, code: 'validation_failed', details: [{ path, message: 'English never shown' }] })
    expect(invalid('body.baseBranch')).toEqual({ key: 'specs.repo.errors.invalidBranch' })
    expect(invalid('ref')).toEqual({ key: 'specs.repo.errors.invalidBranch' })
    expect(invalid('body.paths.0')).toEqual({ key: 'specs.repo.errors.folders' })
    expect(invalid('body.title').key).toBe('specs.project.errors.invalidText')
    expect(repoProblem(err('conflict', { reason: 'already_in_repository', branch: 'main' }))).toEqual({ key: 'specs.repo.errors.alreadyInRepository', values: { branch: 'main' } })
  })

  test('the folders of an import are read as a person writes them: with a slash or a dot at the start, a slash at the end, empty lines', () => {
    expect(typedPaths('')).toEqual([])
    expect(typedPaths(' .nexgile/specs/refunds/ \n\n/docs/specs\n./docs/specs\n')).toEqual(['.nexgile/specs/refunds', 'docs/specs'])
  })

  test("RPO-3.2, Azure DevOps' reasons: the permission by its name, the sign-in refused, a refusal, busy (retryable), turned off, a repository gone from the connection", () => {
    const missing = repoProblem(err('conflict', { reason: 'azure_devops_permission_missing', scope: 'Contribute to pull requests' }))
    expect(en(missing.key, missing.values)).toBe('Azure DevOps does not let the connection do this. It needs "Contribute to pull requests" on the repository.')
    expect(repoProblem(err('conflict', { reason: 'azure_devops_access_unavailable', cause: 'credential_expired' })).key).toBe('specs.repo.errors.azureDevOpsAccessUnavailable')
    expect(repoProblem(err('conflict', { reason: 'azure_devops_access_unavailable', cause: 'turned_off' })).key).toBe('specs.repo.errors.disabled')
    expect(repoProblem(err('conflict', { reason: 'azure_devops_refused', hostStatus: 403, endpoint: 'pushes.create' })).key).toBe('specs.repo.errors.azureDevOpsRefused')
    for (const reason of ['azure_devops_unavailable', 'azure_devops_rate_limited']) expect(repoProblem(err('unavailable', { reason, hostStatus: 503 }, 503))).toEqual({ key: 'specs.repo.errors.azureDevOpsUnavailable', retryable: true })
    expect(repoProblem(err('conflict', { reason: 'repository_removed', provider: 'azure_devops' })).key).toBe('specs.repo.errors.repositoryRemovedAzureDevOps')
  })

  test("RPO-4, Bitbucket's reasons: the scope by its name, the token refused, a refusal, busy (retryable), turned off, a repository gone from the connection", () => {
    const missing = repoProblem(err('conflict', { reason: 'bitbucket_scope_missing', scope: 'pullrequest:write' }))
    expect(en(missing.key, missing.values)).toBe("The connection's token may not do this. It needs the permission pullrequest:write in Bitbucket.")
    expect(repoProblem(err('conflict', { reason: 'bitbucket_access_unavailable', cause: 'credential_expired' })).key).toBe('specs.repo.errors.bitbucketAccessUnavailable')
    expect(repoProblem(err('conflict', { reason: 'bitbucket_access_unavailable', cause: 'turned_off' })).key).toBe('specs.repo.errors.disabled')
    expect(repoProblem(err('conflict', { reason: 'bitbucket_refused', hostStatus: 403, endpoint: 'src.create' })).key).toBe('specs.repo.errors.bitbucketRefused')
    for (const reason of ['bitbucket_unavailable', 'bitbucket_rate_limited']) expect(repoProblem(err('unavailable', { reason, hostStatus: 503 }, 503))).toEqual({ key: 'specs.repo.errors.bitbucketUnavailable', retryable: true })
    expect(repoProblem(err('conflict', { reason: 'repository_removed', provider: 'bitbucket' })).key).toBe('specs.repo.errors.repositoryRemovedBitbucket')
    // deleted at the host, or out of the token's sight: not a rule that refuses the change
    expect(repoProblem(err('conflict', { reason: 'repository_not_there', provider: 'bitbucket', hostStatus: 404 })).key).toBe('specs.repo.errors.repositoryNotThere')
    // a provider that no version of the app knows, and none
    for (const details of [{ provider: 'constructor' }, {}]) expect(repoProblem(err('conflict', { reason: 'repository_removed', ...details })).key).toBe('specs.repo.errors.repositoryRemoved')
  })

  test("RUN-19, GitLab's reasons: the api scope sentence, the token refused, a refusal, busy (retryable), a project gone from the connection", () => {
    const scope = repoProblem(err('conflict', { reason: 'api_scope_missing' }))
    expect(scope).toEqual({ key: 'specs.repo.errors.apiScopeMissing' })
    expect(en(scope.key)).toBe('This GitLab token cannot open merge requests (needs the api scope).')
    expect(repoProblem(err('conflict', { reason: 'gitlab_access_unavailable', cause: 'credential_invalid' })).key).toBe('specs.repo.errors.gitlabAccessUnavailable')
    expect(repoProblem(err('conflict', { reason: 'gitlab_refused', gitlabStatus: 403, endpoint: 'createCommit' })).key).toBe('specs.repo.errors.gitlabRefused')
    expect(repoProblem(err('unavailable', { reason: 'gitlab_unavailable', gitlabStatus: 502 }, 503))).toEqual({ key: 'specs.repo.errors.gitlabUnavailable', retryable: true })
    expect(repoProblem(err('unavailable', { reason: 'gitlab_rate_limited', gitlabStatus: 429 }, 503))).toEqual({ key: 'specs.repo.errors.gitlabUnavailable', retryable: true })
    expect(repoProblem(err('conflict', { reason: 'repository_removed', provider: 'gitlab' })).key).toBe('specs.repo.errors.repositoryRemovedGitLab')
    expect(repoProblem(err('conflict', { reason: 'repository_removed', provider: 'github' })).key).toBe('specs.repo.errors.repositoryRemoved')
    expect(repoProblem(err('conflict', { reason: 'repository_removed' })).key).toBe('specs.repo.errors.repositoryRemoved')
    // a failed export read back says the same
    expect(exportOutcome({ id: 'x', projectId: 'p', repositoryId: 'r', repository: 'acme/specs', specIds: [], includeProjectDocuments: false, includeKnowledge: false, baseBranch: 'main', branch: null, commitSha: null, step: 'queued', files: [], findings: [], createdBy: null, createdAt: '', updatedAt: '', finishedAt: null, status: 'failed', pullRequest: null, error: 'conflict', errorDetails: { reason: 'api_scope_missing', step: 'queued' } })).toEqual({ kind: 'failed', problem: { key: 'specs.repo.errors.apiScopeMissing' } })
  })

  test('an export read back: running, its pull request, or why it failed', () => {
    const base = { id: 'x', projectId: 'p', repositoryId: 'r', repository: 'acme-dev/specs-demo', specIds: [], includeProjectDocuments: false, includeKnowledge: false, baseBranch: 'main', branch: 'b', commitSha: null, step: 'pull_request' as const, files: [], findings: [], createdBy: null, createdAt: '', updatedAt: '', finishedAt: null }
    expect(exportOutcome({ ...base, status: 'running', pullRequest: null, error: null, errorDetails: null })).toEqual({ kind: 'running' })
    expect(exportOutcome({ ...base, status: 'updated', pullRequest: { number: 3, url: 'u' }, error: null, errorDetails: null })).toEqual({ kind: 'pullRequest', number: 3, url: 'u', updated: true })
    const failed = exportOutcome({ ...base, status: 'failed', pullRequest: null, error: 'conflict', errorDetails: { reason: 'github_refused', githubStatus: 422 } })
    expect(failed).toEqual({ kind: 'failed', problem: { key: 'specs.repo.errors.githubRefused' } })
  })
})

describe('the import plan', () => {
  const files = [
    file({ path: '.nexgile/specs/demo/design.md', status: 'unchanged', kind: 'design' }),
    file({ path: '.nexgile/specs/Bad_Name/requirements.md', status: 'refused', reason: 'invalid_name', spec: null, kind: null }),
    conflict,
    file({ path: '.nexgile/specs/demo/tasks.md', status: 'tasks_status_only', kind: 'tasks' }),
    file({ path: '.nexgile/specs/demo/workflow.json', status: 'merged', kind: 'workflow', approvals: ['requirements'] }),
  ]

  test('conflicts first, then what changes, then refused and unchanged; counts per result', () => {
    expect(sortedPlan(files).map((f) => f.status)).toEqual(['conflict', 'tasks_status_only', 'merged', 'refused', 'unchanged'])
    expect(planCounts(files)).toMatchObject({ conflict: 1, tasks_status_only: 1, merged: 1, refused: 1, unchanged: 1, new: 0 })
    expect(planChangesSomething({ files })).toBe(true)
    expect(planChangesSomething({ files: [files[0]!, files[1]!] })).toBe(false)
  })

  test('what was imported counts no file that was the same already', () => {
    const paths = files.map((f) => f.path)
    expect(importedCount({ files, applied: paths })).toBe(files.filter((f) => f.status !== 'unchanged').length)
    expect(importedCount({ files, applied: [] })).toBe(0)
  })

  test('rendered: each file with its result and reason, the approvals workflow.json brings, and the conflict to resolve', () => {
    const html = render(createElement(Plan, { plan: anImport(files), files: sortedPlan(files), choices: {}, onChoice: noop, busy: false, changes: true }))
    const text = textOf(html)
    expect(text).toContain('acme-dev/specs-demo at main (abc1234)')
    expect(html).toContain('data-import-file=".nexgile/specs/Bad_Name/requirements.md" data-import-status="refused"')
    expect(text).toContain('Not imported (a name the layout does not allow)')
    expect(text).toContain('Task states only')
    expect(text).toContain('Merged · approves requirements.md')
    expect(text).toContain('1 file to resolve')
    expect(html).toContain('data-conflict-file=".nexgile/specs/demo/requirements.md"')
  })

  test('nothing to apply: the repository has no changes, or each changed file says why it is left out', () => {
    const said = (files: SpecImportFile[]) => /data-import-nothing="">([^<]*)</.exec(render(createElement(Plan, { plan: anImport(files), files, choices: {}, onChoice: noop, busy: false, changes: planChangesSomething({ files }) })))?.[1]
    const same = file({ path: '.nexgile/specs/demo/design.md', status: 'unchanged' })
    expect(said([same])).toBe('Nothing to import: the repository has no changes for these files.')
    expect(said([same, file({ status: 'refused', reason: 'document_locked' })])).toBe('Nothing can be imported now. The list says why for each changed file.')
    expect(said([same, file({ status: 'fast_forward' })])).toBeUndefined()
  })

  test('rendered: what was read has no spec and no steering file, which is not the same as no changes', () => {
    const plan = (list: SpecImportFile[]) => textOf(render(createElement(Plan, { plan: anImport(list), files: list, choices: {}, onChoice: noop, busy: false, changes: false })))
    expect(plan([])).toContain(en('specs.repo.import.noFiles'))
    expect(plan([])).not.toContain(en('specs.repo.import.result'))
    expect(plan([files[0]!])).toContain(en('specs.repo.import.nothing'))
  })

  test('DOC-7: the folders of the specification say how much of them is new', () => {
    const contents = (over: Partial<SpecImportFile>) => file({ path: '.nexgile/specs/contents.json', spec: null, kind: 'contents', ...over })
    const text = (list: SpecImportFile[]) => textOf(render(createElement(Plan, { plan: anImport(list), files: list, choices: {}, onChoice: noop, busy: false, changes: true })))
    expect(text([contents({ status: 'fast_forward', places: 6 })])).toContain('6 changes to the folders')
    expect(text([contents({ status: 'fast_forward', places: 1 })])).toContain('1 change to the folders')
    expect(text([contents({ status: 'unchanged', places: 0 })])).not.toContain('to the folders')
    expect(text([contents({ status: 'refused', reason: 'invalid_contents' })])).toContain('contents.json does not hold the folders of a specification')
  })

  test("SSK-1: a skill's refusals say its own size limit and a name a deleted skill still holds; every reason has words", () => {
    const skills = [
      file({ path: '.nexgile/skills/huge/SKILL.md', status: 'refused', reason: 'too_large', spec: null, kind: 'skill' }),
      file({ path: '.nexgile/skills/old/SKILL.md', status: 'refused', reason: 'name_reserved', spec: null, kind: 'skill' }),
      file({ path: '.nexgile/steering/huge.md', status: 'refused', reason: 'too_large', spec: null, kind: null }),
    ]
    const text = textOf(render(createElement(Plan, { plan: anImport(skills), files: sortedPlan(skills), choices: {}, onChoice: noop, busy: false, changes: false })))
    expect(text).toContain('Not imported (larger than 256 KB, the most a skill can hold)')
    expect(text).toContain('Not imported (a skill deleted here in the last 30 days still holds this name)')
    expect(text).toContain('Not imported (larger than 512 KB)')
    expect(refusalKey(file())).toBeNull()
    // DOC-1.3: a feature's own limit and name
    expect(en(refusalKey(file({ status: 'refused', reason: 'too_large', kind: 'feature' }))!)).toBe('larger than 256 KB, the most a feature can hold')
    expect(en(refusalKey(file({ status: 'refused', reason: 'name_reserved', kind: 'feature' }))!)).toBe('a feature deleted here in the last 30 days still holds this name')
    expect(en(refusalKey(file({ status: 'refused', reason: 'invalid_name', kind: 'feature' }))!)).toBe('a name the layout does not allow')
    // a product, steering or system design document: its limit, a deleted one's file, and one that another document has
    for (const kind of ['product', 'steering', 'system_design'] as const) {
      expect(en(refusalKey(file({ status: 'refused', reason: 'too_large', kind }))!)).toBe('larger than 256 KB, the most a project document can hold')
      expect(en(refusalKey(file({ status: 'refused', reason: 'name_reserved', kind }))!)).toBe('a document deleted here in the last 30 days still holds this file: restore it, or wait')
      expect(en(refusalKey(file({ status: 'refused', reason: 'name_taken', kind }))!)).toBe('another document of the project is written to this file')
      expect(en(refusalKey(file({ status: 'refused', reason: 'invalid_name', kind }))!)).toBe('a name the layout does not allow')
    }
    // DSI-1: an API contract's own limit, also of one named as a spec's file of sources
    expect(refusalKey(file({ status: 'refused', reason: 'too_large', kind: 'contract', path: '.nexgile/specs/login/api/sources.json' }))).toBe('specs.repo.import.refusal.tooLargeContract')
    expect(refusalKey(file({ status: 'refused', reason: 'too_large', kind: null, path: '.nexgile/specs/contents.json' }))).toBe('specs.repo.import.refusal.invalidContents')
    for (const reason of SPEC_IMPORT_REFUSALS) expect(en(refusalKey(file({ status: 'refused', reason }))!)).not.toBe(refusalKey(file({ status: 'refused', reason })))
  })
})

describe('resolving a conflict', () => {
  test('a side for the whole file, a side per region, or text; incomplete choices resolve nothing', () => {
    expect(resolutionOf(conflict, { kind: 'take', side: 'theirs' })).toEqual({ take: 'theirs' })
    expect(resolutionOf(conflict, { kind: 'regions', sides: ['theirs', 'mine'] })).toEqual({ regions: ['theirs', 'mine'] })
    expect(resolutionOf(conflict, { kind: 'regions', sides: ['theirs', null] })).toBeNull()
    expect(resolutionOf(conflict, { kind: 'edit', text: 'Mine and theirs.\n' })).toEqual({ text: 'Mine and theirs.\n' })
    expect(resolutionOf(conflict, { kind: 'edit', text: '<<<<<<< ours\nA\n=======\nB\n>>>>>>> theirs\n' })).toBeNull()
    expect(resolutionOf(conflict, undefined)).toBeNull()
    const { resolutions, missing } = resolutionsFor([conflict, file({ path: 'x/tasks.md', status: 'conflict', chunks: conflict.chunks })], { [conflict.path]: { kind: 'take', side: 'mine' } })
    expect(resolutions).toEqual({ [conflict.path]: { take: 'mine' } })
    expect(missing).toEqual(['x/tasks.md'])
  })

  test('"Take theirs" in one region keeps the merged text around it', () => {
    expect(textWith(conflict, ['theirs', 'mine'])).toBe('# Requirements\n\nThe shopper pays by card or by bank transfer.\n\nMore.\nA.\n')
  })

  test('rendered: both sides of each region in a table, Keep ours, Take theirs and Edit; the chosen side is pressed', () => {
    const html = render(createElement(ConflictView, { file: conflict, choice: { kind: 'take', side: 'theirs' }, onChange: noop }))
    expect(textOf(html)).toContain('Keep ours Take theirs Edit')
    expect(html).toContain('aria-pressed="true" data-conflict-take="theirs"')
    expect(html).toContain('<th scope="col" class="w-1/2 px-2 py-1 font-medium">In Nexgile Specs</th>')
    expect(textOf(html)).toContain('The shopper pays by card. The shopper pays by card or by bank transfer.')
    expect(html).toContain('data-conflict-region="1"')
    expect(textOf(html)).toContain('Conflict 2 of 2')
    const editing = render(createElement(ConflictView, { file: conflict, choice: { kind: 'edit', text: '<<<<<<< a\nx\n=======\ny\n>>>>>>> b\n' }, onChange: noop }))
    expect(editing).toContain('data-conflict-markers=""')
    expect(editing).toContain('aria-invalid="true"')
  })
})

test('another preview keeps the choices of the files that are as they were on both sides', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((slug) => ({ ...conflict, path: `.nexgile/specs/${slug}/design.md`, revision: 3, blobSha: SHA })) as [SpecImportFile, SpecImportFile, SpecImportFile]
  const choice = { kind: 'take' as const, side: 'mine' as const }
  const choices = { [a.path]: choice, [b.path]: choice, [c.path]: choice }
  const after = [a, { ...b, revision: 4 }, { ...c, blobSha: 'f'.repeat(40) }]
  expect(choicesKept([a, b, c], after, choices)).toEqual({ [a.path]: choice })
  expect(choicesKept([a], [{ ...a, status: 'merged' }], choices)).toEqual({})
})

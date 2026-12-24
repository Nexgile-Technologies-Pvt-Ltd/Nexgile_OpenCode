/**
 * CIX-5 in the web app: the folders of a repository that are not counted, in the project's settings. Every reason has
 * its sentence, each row offers only the choices that can hold, and a refused choice says why. The words of the rows
 * under the coverage and in the workspaces' index dialog name the repository's rule file or the project's setting.
 */
import { describe, expect, test } from 'bun:test'
import { CODE_COVERAGE_ERRORS, CODE_RULE_CAUSES, CODE_RULE_SIGNS, PlatformApiError, type CodeRuleFolder, type CodeRules } from '@nexgile/platform-client'
import { FOLDER_SIGNS, RULE_CAUSES } from '@nexgile/shared/codebase-index/repository-rules'
import en from '@nexgile/shared/i18n/locales/en.json'
import { leftOutPhrase, type LeftOutRow } from '../code/left-out'
import { AnotherFolder, folderActions, folderProblem, folderReasonKey, FolderList, FOLDERS_ERROR_KEYS } from '../components/CodeFolders'
import { render } from './fixtures'

const words = en as Record<string, string>
const FOLDER: CodeRuleFolder = { path: 'vendor', reason: 'dependency', cause: 'folder', sign: 'library_list', files: 15_000, code: 14_000, partial: false, choice: null }
const RULES: CodeRules = { repositoryId: '01900000-0000-7000-8000-000000000001', enabled: true, commitSha: 'a'.repeat(40), folders: [FOLDER], foldersTruncated: false, truncated: false, error: null }
const list = (over: Partial<CodeRules>) => render(<FolderList rules={{ ...RULES, ...over }} busy={false} onChoose={() => {}} />)

describe('the folders of a repository', () => {
  test('the client and the rules know the same causes and signs, and each has its own sentence', () => {
    expect([...CODE_RULE_CAUSES, 'type'].sort()).toEqual([...RULE_CAUSES].sort())
    expect([...CODE_RULE_SIGNS].sort()).toEqual([...FOLDER_SIGNS].sort())
    const keys = new Set([
      ...CODE_RULE_CAUSES.filter(c => c !== 'folder').map(cause => folderReasonKey({ ...FOLDER, cause, sign: null })),
      ...CODE_RULE_SIGNS.map(sign => folderReasonKey({ ...FOLDER, sign })),
      folderReasonKey({ ...FOLDER, cause: 'attributes', reason: 'generated' }),
      folderReasonKey({ ...FOLDER, cause: 'setting', reason: null, choice: 'count' }),
    ])
    expect(keys.size).toBe(CODE_RULE_CAUSES.length - 1 + CODE_RULE_SIGNS.length + 2)
    for (const key of keys) expect([key, typeof words[key]]).toEqual([key, 'string'])
    for (const error of CODE_COVERAGE_ERRORS) expect([error, typeof words[FOLDERS_ERROR_KEYS[error]]]).toEqual([error, 'string'])
  })

  test('a row offers what can hold: nothing for node_modules, an ignore file, the root, or a folder without a text file', () => {
    expect(folderActions(FOLDER)).toEqual(['count'])
    expect(folderActions({ ...FOLDER, cause: 'header', partial: true })).toEqual(['count'])
    expect(folderActions({ ...FOLDER, cause: 'always' })).toEqual([])
    expect(folderActions({ ...FOLDER, cause: 'ignore_file', reason: 'ignored' })).toEqual([])
    expect(folderActions({ ...FOLDER, cause: 'ignore_file', reason: 'ignored', choice: 'count' })).toEqual([null])
    expect(folderActions({ ...FOLDER, cause: 'file_name', path: '' })).toEqual([])
    expect(folderActions({ ...FOLDER, code: 0 })).toEqual([])
    expect(folderActions({ ...FOLDER, cause: 'setting', reason: null, choice: 'count' })).toEqual(['leave_out', null])
    expect(folderActions({ ...FOLDER, cause: 'setting', reason: 'setting', choice: 'leave_out', files: 0, code: 0 })).toEqual(['count', null])
  })

  test('the list names each folder as text with its reason and number, and labels its buttons with the folder', () => {
    const html = list({ folders: [FOLDER, { ...FOLDER, path: 'src/<img src=x onerror=alert(1)>/生成', reason: 'generated', cause: 'header', sign: null, files: 1, code: 1, partial: true }, { ...FOLDER, path: '', cause: 'file_name', reason: 'generated', sign: null, files: 2 }] })
    expect(html).toContain('Copied libraries: it holds a package manager&#x27;s list. 15,000 files.')
    expect(html).toContain('aria-label="Count this folder: vendor"')
    expect(html).toContain('Generated: the first lines of the files say so. 1 file in it, not all.')
    expect(html).toContain('src/&lt;img src=x onerror=alert(1)&gt;/生成')
    expect(html).not.toContain('<img')
    expect(html).toContain('Files at the root')
    expect(html.match(/data-code-folder-action/g)).toHaveLength(2)
  })

  test('nothing left out; the switch off offers no choice; an unread repository shows its choices without numbers', () => {
    expect(list({ folders: [] })).toContain('Every folder of this repository is counted.')
    expect(list({ enabled: false })).not.toContain('data-code-folder-action')
    const unread = list({ error: 'paused', commitSha: null, folders: [{ ...FOLDER, cause: 'setting', sign: null, reason: null, choice: 'count', files: 0, code: 0 }] })
    expect(unread).toContain('Counted: this project chose so.')
    expect(unread).not.toContain('0 files')
    expect(list({ error: 'paused', commitSha: null, folders: [] })).toBe('')
  })

  test("RPO-2.1: a GitLab repository's reasons name GitLab, and one that is being read may be tried again", () => {
    for (const error of ['host_unavailable', 'rate_limited', 'access_refused', 'missing_scope', 'reading_files', 'not_supported'] as const) {
      expect(words[FOLDERS_ERROR_KEYS[error]], error).toBeString()
      expect(words[FOLDERS_ERROR_KEYS[error]]!).not.toContain('GitHub')
    }
    expect(words[FOLDERS_ERROR_KEYS.missing_scope]).toContain('read_api or api')
    expect(words[FOLDERS_ERROR_KEYS.access_refused]).toStartWith('{{host}} refuses')
  })

  test('a refused choice says why', () => {
    const refused = (code: string, details?: unknown, status = 409) => folderProblem(new PlatformApiError({ status, code: code as never, message: 'x', requestId: 'r', details }))
    for (const [reason, key] of [['folder_not_found', 'notFound'], ['never_counted', 'neverCounted'], ['ignore_file', 'ignoreFile']] as const) expect(refused('conflict', { reason }).key).toBe(`specs.codeFolders.error.${key}`)
    expect(refused('conflict', { reason: 'repository_removed' }).key).toBe('specs.codeFolders.unread.repositoryRemoved')
    // a credential that is refused or may not read: another try does not help, so none is offered
    for (const reason of ['gitlab_access_unavailable', 'azure_devops_access_unavailable', 'bitbucket_access_unavailable']) expect(refused('conflict', { reason })).toEqual({ key: 'specs.codeFolders.error.accessRefused' })
    expect(refused('conflict', { reason: 'missing_scope', scope: 'read_api' })).toEqual({ key: 'specs.codeFolders.error.missingScope' })
    expect(refused('limit_reached', { limit: 'code_folders', max: 100 }, 422)).toEqual({ key: 'specs.codeFolders.error.tooMany', values: { max: 100 } })
    expect(refused('validation_failed', [], 400).key).toBe('specs.codeFolders.error.invalid')
    expect(refused('unavailable', undefined, 503)).toMatchObject({ retryable: true })
    expect(refused('forbidden', undefined, 403)).toMatchObject({ notAllowed: true })
  })
})

describe('where a refusal is said', () => {
  const NOT_FOUND = { key: 'specs.codeFolders.error.notFound' }
  const words = 'The default branch has no such folder.'
  const field = (refused: { folder: string; typed: boolean; problem: { key: string } } | null, missing = false) =>
    render(<AnotherFolder rules={RULES} value="src/legcy" busy={false} missing={missing} refused={refused} onType={() => {}} onChoose={() => {}} />)

  test('of a row: in that row, not above a hundred others', () => {
    const folders = [FOLDER, { ...FOLDER, path: 'gen' }, { ...FOLDER, path: 'third_party' }]
    const html = render(<FolderList rules={{ ...RULES, folders }} busy={false} refused={{ folder: 'gen', typed: false, problem: NOT_FOUND }} onChoose={() => {}} />)
    const rows = html.split('<li').slice(1)
    expect(rows.map(row => row.includes(words))).toEqual([false, true, false])
  })

  test('of the field: below it, and the field is told apart as wrong', () => {
    const refused = { folder: 'gen', typed: true, problem: NOT_FOUND }
    expect(render(<FolderList rules={{ ...RULES, folders: [{ ...FOLDER, path: 'gen' }] }} busy={false} refused={refused} onChoose={() => {}} />)).not.toContain(words)
    const html = field(refused)
    expect(html).toContain(words)
    const [, described] = /aria-describedby="([^"]+)"/.exec(html)!
    expect(html).toContain(`id="${described}"`)
    expect(html).toContain('aria-invalid="true"')
    expect(html.indexOf(words)).toBeGreaterThan(html.indexOf('<input'))
    expect(field(null, true)).toContain('Enter a folder of the repository')
    expect(field({ ...refused, typed: false })).not.toContain('aria-invalid')
  })
})

describe('the words of what is not counted', () => {
  test("a rule file of the repository, the project's setting, and folders by name", () => {
    const rows: Array<[LeftOutRow['reason'], string | null, string]> = [
      ['dependency', '.gitattributes', '{{files}} copied libraries ({{label}} says so)'],
      ['generated', '.gitattributes', '{{files}} generated ({{label}} says so)'],
      ['ignored', '.nexgileignore', '{{files}} left out by {{label}}'],
      ['setting', 'legacy', "{{files}} in {{label}} (left out by the project's settings)"],
      ['setting', null, "{{files}} left out by the project's settings"],
      ['dependency', 'vendor', '{{files}} in {{label}} (copied or downloaded libraries)'],
      ['ignored', '.claude', "{{files}} in {{label}} (a tool's folder)"],
    ]
    for (const [reason, label, text] of rows) expect([label, words[leftOutPhrase({ reason, label, files: 2 }).key]]).toEqual([label, text])
  })

  test('DBR-7: the tests of a repository, which the coverage does not count', () => {
    const phrase = leftOutPhrase({ reason: 'tests', label: null, files: 2 })
    expect(['one', 'other'].map((n) => words[`${phrase.key}_${n}`])).toEqual(['{{files}} test', '{{files}} tests'])
  })
})

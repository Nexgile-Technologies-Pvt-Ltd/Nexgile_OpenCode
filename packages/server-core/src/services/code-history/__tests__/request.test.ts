/**
 * The history of lines as platform-api gets it (DBR-3.2, request.ts), asked of repositories built for it: the changes as
 * data, who wrote them, what is masked and left out, and a commit that the clone does not have yet.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { rmSync } from 'node:fs'
import { dirname } from 'node:path'
import type { CodeHistoryAnswer, CodeHistoryRequest } from '@nexgile/shared/protocol'
import { answerCodeHistoryRequest, type CodeHistoryRepository } from '../request.ts'
import { AUTHOR, BuiltRepository, git } from './repository.ts'

/** Git 2.45 and later end a time in UTC with "Z" (macOS has such a one), the ones before with "+00:00". */
const midnight = (day: string): string => expect.stringMatching(new RegExp(`^${day}T00:00:00(Z|\\+00:00)$`))

const FILE = 'src/terms.ts'
const terms = (limit: number, note = '') => `export function dueDate(invoice) {\n  const limit = ${limit}${note}\n  return addDays(invoice.date, limit)\n}\n`
/** What a key of a cloud provider looks like, put together here so that this file has none. */
const KEY = ['AK', 'IA', 'QQQQ', 'TESTKEYEXAMP'].join('')

let repo: BuiltRepository
const folders: string[] = []
beforeEach(() => { repo = new BuiltRepository() })
afterEach(() => {
  repo.remove()
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

const ask = (commit: string, more: Partial<CodeHistoryRequest> = {}, at: Partial<CodeHistoryRepository> = {}) =>
  answerCodeHistoryRequest(
    { root: repo.path, workspaceRootPath: repo.path, fetchSettings: ['-c', 'protocol.file.allow=always'], ...at },
    { repository: 'acme-dev/shop', repositoryId: 'r1', session: 'job:0190a000-0000-7000-8000-0000000000c1', commit, file: FILE, from: 2, to: 2, ...more },
  )
function answered(answer: CodeHistoryAnswer) {
  if (answer.state !== 'answered') throw new Error(JSON.stringify(answer))
  return answer
}

describe('answerCodeHistoryRequest', () => {
  it('gives each change with its text and its lines, and who wrote them apart from it', async () => {
    const first = repo.commit('Add terms', { 'lib/terms.ts': terms(30) })
    const second = repo.commit('Pay within 37 days\n\nThe law gives public buyers a week more.\n\nCo-authored-by: Rita Reviewer <rita@acme.test>\nSigned-off-by: GitHub <noreply@github.com>', { 'lib/terms.ts': null, [FILE]: terms(37) })
    // what came later is not asked about
    repo.commit('Pay within 90 days', { [FILE]: terms(90) })
    const logged: unknown[] = []
    const answer = answered(await ask(second, {}, { log: fields => logged.push(fields) }))
    expect(answer).toMatchObject({ total: 2, passedOver: 0, end: 'first', comments: [], commentsCommit: null })
    expect(answer.changes).toEqual([
      { commit: second, date: midnight('2020-01-03'), how: 'changed', file: FILE, from: 2, to: 2, message: expect.stringContaining('The law gives public buyers a week more.'), difference: expect.stringMatching(/^-.*limit = 30\n\+.*limit = 37$/m) },
      { commit: first, date: midnight('2020-01-02'), how: 'added', file: 'lib/terms.ts', from: 2, to: 2, message: 'Add terms', difference: expect.stringContaining('limit = 30') },
    ])
    expect(answer.people.sort()).toEqual([AUTHOR, 'Rita Reviewer', 'paula@acme.test', 'rita@acme.test'])
    expect(logged).toEqual([{ result: 'first', seconds: expect.any(Number), changes: 2, fetched_kb: 0 }])
  })

  it('masks a key in a text, and in the lines', async () => {
    const commit = repo.commit(`Use ${KEY}`, { [FILE]: terms(37, ` // ${KEY}`) })
    expect(JSON.stringify(answered(await ask(commit)))).not.toContain(KEY)
  })

  it('gives the comments of the code graph that are near, for the file as it is there', async () => {
    const commit = repo.commit('Add terms', { [FILE]: terms(37) })
    const comments = async (file: string) => (file === FILE ? { comments: [{ kind: 'why', line: 2, text: 'The auditors asked for it.' }], commit } : null)
    expect(answered(await ask(commit, {}, { comments: comments as NonNullable<CodeHistoryRepository['comments']> }))).toMatchObject({ comments: [{ line: 2, text: 'The auditors asked for it.' }], commentsCommit: commit })
    // a graph that does not answer takes nothing away
    expect(answered(await ask(commit, {}, { comments: async () => { throw new Error('boom') } })).comments).toEqual([])
  })

  it('says why there is no history', async () => {
    const commit = repo.commit('Add', { [FILE]: terms(37), '.env': 'KEY=1\n', '.agentignore': 'secret/\n', 'secret/a.ts': 'x\n', 'logo.png': '\u0000\u0001\u0002' })
    const none = async (more: Partial<CodeHistoryRequest>, at = commit) => ask(at, more)
    expect(await none({ file: 'src/none.ts' })).toEqual({ state: 'none', code: 'not_found' })
    expect(await none({ from: 400, to: 400 })).toEqual({ state: 'none', code: 'lines_outside' })
    expect(await none({ file: '.env', from: 1, to: 1 })).toEqual({ state: 'none', code: 'hidden' })
    expect(await none({ file: 'logo.png', from: 1, to: 1 })).toEqual({ state: 'none', code: 'not_text' })
    expect(await none({}, 'f'.repeat(40))).toEqual({ state: 'none', code: 'commit_not_found' })
  })

  it('fetches a commit that came after the clone\'s last fetch, and leaves the branch where it was', async () => {
    repo.commit('Add terms', { [FILE]: terms(30) })
    const clone = repo.clone('--filter=blob:none')
    folders.push(dirname(clone))
    const before = git(clone, ['rev-parse', 'HEAD'])
    const newer = repo.commit('Pay within 37 days', { [FILE]: terms(37) })
    const answer = answered(await ask(newer, {}, { root: clone, workspaceRootPath: clone }))
    expect(answer.changes.map(change => change.message)).toEqual(['Pay within 37 days', 'Add terms'])
    expect([git(clone, ['rev-parse', 'HEAD']), git(clone, ['status', '--porcelain'])]).toEqual([before, ''])
  })
})

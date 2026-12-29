/**
 * QAL-2: who changed the code that a difference is about, when it came with a commit and no pull request says it (drift/differences/who-changed.ts):
 * the commit is looked for among those of the file, on OPS-01's fake GitHub and PLT-06's fake GitLab with real Git repositories.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { checkNamedCode } from '../differences/check-code.ts'
import { COMMITS_LOOKED_THROUGH, readWhoChanged } from '../differences/who-changed.ts'
import { DIFFERENCES_PUSH_JOB } from '../differences/queue.ts'
import { A, basket, byAutomation, byPullRequest, CODE, code, deps, env, follow, gh, git, GITHUB, headOf, list, nextTest, one, pushEvent, record, repo, requirement, run, scene, startWorld, stopWorld, w, type Code, type Files, type Host, type Scene } from './differences-world.ts'

beforeAll(() => startWorld('qal2w'), 90_000)
afterAll(stopWorld, 60_000)
beforeEach(nextTest, 60_000)

const DAY = '2026-12-01T09:00:00.000Z'
const on = (days: number) => new Date(Date.parse(DAY) + days * 86_400_000)
/** A commit of somebody on the default branch, and the push that brings it. */
function by(host: Host, name: string, message: string, at: Date, files: Files): string {
  return repo[host].write('main', files, { parent: headOf(host)!, message, at, author: { name, email: 'somebody@example.test' } })!
}
async function pushed(s: Scene, before: string): Promise<void> {
  await deps.git.bus.publish(pushEvent(s.host, 'main', before, headOf(s.host)))
  await follow()
}
/** What the code's side says of whose words it has. */
async function whose(s: Scene, number = 1) {
  const side = (await one(s, number)).places.find((p) => p.kind === 'code')!
  return { by: side.by?.name ?? null, since: side.since, says: side.says, change: side.code!.change ?? null }
}
const pageOf = (host: Host, sha: string) => (host === 'github' ? `${gh.webUrl}/${GITHUB}/commit/${sha}` : `https://gitlab.test/acme/platform/shop/-/commit/${sha}`)

for (const host of ['github', 'gitlab'] as const) {
  describe(`on ${host}`, () => {
    test('a check finds it: the commit that gave the lines their words, not the ones after it', async () => {
      const s = await scene({ host })
      const ana = by(host, 'Ana Perez', 'Baskets go after two weeks\n\nThe table was too large.', on(1), { [s.file]: CODE(14) })
      by(host, 'Ben Okafor', 'Words of the job', on(2), { [s.file]: CODE(14, 5) })
      const head = by(host, 'Cem Kaya', 'Something else', on(3), { [`${s.dir}/other.ts`]: 'export const other = 1\n' })
      expect(await record(s, byAutomation(s, { commit: head }), basket(s, { code: [code(s, { commit: head, value: '14 days' })] }))).toMatchObject([{ is: 'new' }])
      expect((await whose(s)).change).toBeNull()
      await follow()
      expect(await whose(s)).toEqual({ by: 'Ana Perez', since: on(1).toISOString(), says: 'const KEEP_DAYS = 14', change: { commit: ana, url: pageOf(host, ana), words: 'Baskets go after two weeks' } })
    })

    test('a push gives the lines other words: it is the one of the push now', async () => {
      const s = await scene({ host })
      await record(s, byAutomation(s), basket(s))
      await follow()
      // the file was there from its first commit on
      expect(await whose(s)).toMatchObject({ says: 'const KEEP_DAYS = 60', change: { commit: s.commit } })
      const before = headOf(host)!
      const ben = by(host, 'Ben Okafor', 'Keep them for 45 days', on(4), { [s.file]: CODE(45) })
      await pushed(s, before)
      expect(await whose(s)).toEqual({ by: 'Ben Okafor', since: on(4).toISOString(), says: 'const KEEP_DAYS = 45', change: { commit: ben, url: pageOf(host, ben), words: 'Keep them for 45 days' } })
    })

    test('a file with another name, on other lines, is nobody’s change', async () => {
      const s = await scene({ host })
      const ana = by(host, 'Ana Perez', 'Two weeks', on(1), { [s.file]: CODE(14) })
      const to = `${s.dir}/baskets/clear.ts`
      const head = by(host, 'Ben Okafor', 'Tidy up', on(2), { [s.file]: null, [to]: CODE(14, 1) })
      await record(s, byAutomation(s, { commit: head }), basket(s, { code: [code(s, { commit: head, path: to, value: '14 days' })] }))
      await follow()
      expect(await whose(s)).toMatchObject({ by: 'Ana Perez', change: { commit: ana, words: 'Two weeks' } })
    })
  })
}

test('the numbers of a mainframe’s cards: nobody’s change, and the difference waits for the same lines', async () => {
  const s = await scene()
  const program = (days: number, above = 0) => ['       IDENTIFICATION DIVISION.', '       PROGRAM-ID. CLRBASK.', '       PROCEDURE DIVISION.', ...Array<string>(above).fill('      * T4711'), `           IF WS-AGE-DAYS > ${days}`, '              PERFORM DROP-BASKET', '           END-IF.', '']
  const numbered = (lines: string[]) => lines.map((l, i) => (l === '' ? l : l.padEnd(72) + String((i + 1) * 100).padStart(8, '0'))).join('\n')
  const file = `${s.dir}/CLRBASK.cbl`
  const ana = by('github', 'Ana Perez', 'Two weeks', on(1), { [file]: numbered(program(14)) })
  // what a check read is found with the numbers that it copied, and kept without them
  const extract = numbered(program(14)).split('\n')[3]!
  const [read] = await checkNamedCode(env, A, s.projectId, [{ repositoryId: git.github, commit: ana, path: file, line: 4, extract, value: '14 days' }])
  expect(read).toMatchObject({ is: 'there', code: { lineFrom: 4, code: '           IF WS-AGE-DAYS > 14' } })
  await record(s, byAutomation(s, { commit: ana }), basket(s, { code: [(read as { code: Code }).code] }))
  // one that was kept with them, as all were before
  await record(s, byAutomation(s, { commit: ana }), basket(s, { question: 'How old is a basket that is dropped?', passages: [requirement(s, '2.1', { value: '90 days' })], code: [code(s, { commit: ana, path: file, lineFrom: 4, code: extract, value: '14 days' })] }))
  await follow()
  /** The code's side of both: what it says and comes to, its line, and the commit that gave it its words. */
  const all = async () =>
    (await list(s)).toSorted((a, b) => a.number - b.number).map((d) => {
      const { gone, says, value, code: at } = d.places.find((p) => p.kind === 'code')!
      return [d.state, gone, says?.trim(), value, at!.lineFrom, at!.change?.words ?? null]
    })
  const kept = extract.trim()
  expect(await all()).toEqual([['open', false, 'IF WS-AGE-DAYS > 14', '14 days', 4, 'Two weeks'], ['open', false, kept, '14 days', 4, 'Two weeks']])
  const before = headOf('github')!
  by('github', 'Ben Okafor', 'New numbers', on(2), { [file]: numbered(program(14, 2)) })
  await pushed(s, before)
  expect(await all()).toEqual([['open', false, 'IF WS-AGE-DAYS > 14', '14 days', 6, 'Two weeks'], ['open', false, kept, '14 days', 6, 'Two weeks']])
  const next = headOf('github')!
  by('github', 'Cem Kaya', 'Three weeks', on(3), { [file]: numbered(program(21, 3)) })
  await pushed(s, next)
  const changed = ['open', false, 'IF WS-AGE-DAYS > 21', '21 days', 7, 'Three weeks']
  expect(await all()).toEqual([changed, changed])
  const last = headOf('github')!
  by('github', 'Dora Lind', 'No numbers', on(4), { [file]: program(21, 3).join('\n') })
  await pushed(s, last)
  expect(await all()).toEqual([changed, changed])
})

test('the numbers of a mainframe’s cards: words that were kept with them are looked for before a push that only numbered the lines', async () => {
  const s = await scene()
  const program = (first: number) => ['       PROGRAM-ID. OLDBASK.', '       PROCEDURE DIVISION.', '           IF WS-AGE-DAYS > 14', '              PERFORM DROP-BASKET', '           END-IF.', ''].map((l, i) => (l === '' ? l : l.padEnd(72) + String(first + i * 100).padStart(8, '0'))).join('\n')
  const file = `${s.dir}/OLDBASK.cbl`
  by('github', 'Ana Perez', 'Two weeks', on(1), { [file]: program(100) })
  const ben = by('github', 'Ben Okafor', 'New numbers', on(2), { [file]: program(5000) })
  await record(s, byAutomation(s, { commit: ben }), basket(s, { code: [code(s, { commit: ben, path: file, lineFrom: 3, code: program(5000).split('\n')[2]!, value: '14 days' })] }))
  await follow()
  expect(await whose(s)).toMatchObject({ by: 'Ana Perez', change: { words: 'Two weeks' } })
})

test('taken back to what it was: whoever took it back; and a merge is not the change, the commit of its branch is', async () => {
  const s = await scene()
  by('github', 'Ana Perez', 'Two weeks', on(1), { [s.file]: CODE(14) })
  const cem = by('github', 'Cem Kaya', 'Revert "Two weeks"', on(2), { [s.file]: CODE(60) })
  await record(s, byAutomation(s, { commit: cem }), basket(s, { code: [code(s, { commit: cem })] }))
  await follow()
  expect(await whose(s)).toMatchObject({ by: 'Cem Kaya', change: { commit: cem } })

  const before = headOf('github')!
  repo.github.write('basket-days', {}, { parent: before, message: 'begin' })
  const branch = repo.github.write('basket-days', { [s.file]: CODE(30) }, { message: 'A month', at: on(3), author: { name: 'Dina Roth', email: 'dina@example.test' } })!
  by('github', 'Ben Okafor', 'Meanwhile', on(4), { [`${s.dir}/meanwhile.ts`]: 'export {}\n' })
  expect(repo.github.merge('main', branch, { message: 'Merge branch basket-days' })).not.toBeNull()
  await pushed(s, before)
  expect(await whose(s)).toMatchObject({ by: 'Dina Roth', says: 'const KEEP_DAYS = 30', change: { commit: branch, words: 'A month' } })
})

test('a pull request says it itself, until a commit after it changes the lines again', async () => {
  const s = await scene()
  await record(s, byPullRequest(s), basket(s))
  await follow()
  expect(await whose(s)).toMatchObject({ by: 'mia-member', change: null })
  const before = headOf('github')!
  by('github', 'Ben Okafor', 'Keep them for 45 days', on(4), { [s.file]: CODE(45) })
  await pushed(s, before)
  expect(await whose(s)).toMatchObject({ by: 'Ben Okafor', change: { words: 'Keep them for 45 days' } })
})

test('a secret in the words is hidden, and long words end', async () => {
  const s = await scene()
  const secret = `ghp_${'A1b2C3d4'.repeat(5)}`
  const head = by('github', 'Ana Perez', `Two weeks ${secret} ${'and more '.repeat(60)}`, on(1), { [s.file]: CODE(14) })
  await record(s, byAutomation(s, { commit: head }), basket(s, { code: [code(s, { commit: head, value: '14 days' })] }))
  await follow()
  const { change } = await whose(s)
  expect(change!.words).toStartWith('Two weeks ')
  expect(change!.words).not.toContain(secret)
  expect(change!.words!.length).toBeLessThanOrEqual(300)
})

test('older than what is gone through: nobody is named, and it is not looked up again until the lines have other words', async () => {
  const s = await scene()
  for (let i = 1; i <= COMMITS_LOOKED_THROUGH; i++) by('github', 'Ben Okafor', `more ${i}`, on(i), { [s.file]: CODE(60, i) })
  const head = headOf('github')!
  await record(s, byAutomation(s, { commit: head }), basket(s, { code: [code(s, { commit: head })] }))
  await follow()
  expect(await whose(s)).toMatchObject({ by: null, change: null })
  // nothing is left to look up: a host that answers nothing is not asked
  expect(await readWhoChanged({ ...env, host: () => { throw new Error('asked') } }, A, { projectId: s.projectId, repositoryId: git.github })).toBe(0)
  by('github', 'Dina Roth', 'A month', on(20), { [s.file]: CODE(30, COMMITS_LOOKED_THROUGH) })
  await pushed(s, head)
  expect(await whose(s)).toMatchObject({ by: 'Dina Roth', change: { words: 'A month' } })
})

test('a host that cannot say it leaves it open, and one that does not answer is asked again', async () => {
  const s = await scene()
  await record(s, byAutomation(s), basket(s))
  const real = env.host(A, { id: git.github, owner: 'octo-org', name: 'shop' } as never)
  const failing = Object.assign(Object.create(real) as typeof real, { lastChangeOf: async () => { throw new Error('no answer') } })
  await expect(readWhoChanged({ ...env, host: () => failing }, A, { projectId: s.projectId, repositoryId: git.github })).rejects.toThrow('no answer')
  expect((await run(DIFFERENCES_PUSH_JOB)).filter(Boolean)).toEqual([])
  expect((await whose(s)).change).toMatchObject({ commit: s.commit })
  // a host without the words of a commit
  await w.t.admin`update drift_difference_places set change_for = null, change_commit = null where project_id = ${s.projectId}`
  expect(await readWhoChanged({ ...env, host: () => Object.assign(Object.create(real) as typeof real, { textOfCommit: undefined }) }, A, { projectId: s.projectId, repositoryId: git.github })).toBe(0)
  expect(await whose(s)).toMatchObject({ by: null, change: null })
})

test('one of a pull request that is not merged is left alone', async () => {
  const s = await scene()
  await record(s, byPullRequest(s, { merged: false }), basket(s))
  await follow()
  expect(await w.t.admin`select change_for from drift_difference_places where project_id = ${s.projectId} and kind = 'code'`).toEqual([{ change_for: null }] as never)
})

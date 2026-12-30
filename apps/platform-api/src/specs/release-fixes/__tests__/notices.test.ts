/** RPO-14: when a fix is told about, and the work item that is made of one. Pure. */
import { describe, expect, test } from 'bun:test'
import { CreateWorkItemBody, WORK_ITEM_LIMITS } from '@nexgile/platform-client'
import { toldAt } from '../notices.ts'
import { releaseFixPayloadOf } from '../pushes.ts'
import type { AnsweredPlace } from '../store.ts'
import { filesOf } from '../view.ts'
import { workItemFor, type FixedIn } from '../work-item.ts'

const FIX = 'abc1234'.padEnd(40, '0')
const MAIN = 'def5678'.padEnd(40, '0')

describe('toldAt', () => {
  test('the first 06:00 UTC that is a day after the fix was found, or later', () => {
    const said = (at: string) => toldAt(new Date(at)).toISOString()
    expect(said('2026-12-20T05:59:00.000Z')).toBe('2026-12-21T06:00:00.000Z')
    expect(said('2026-12-20T06:00:00.000Z')).toBe('2026-12-21T06:00:00.000Z')
    expect(said('2026-12-20T06:00:00.001Z')).toBe('2026-12-22T06:00:00.000Z')
    expect(said('2026-12-30T23:00:00.000Z')).toBe('2027-01-01T06:00:00.000Z')
  })
})

describe('workItemFor', () => {
  const repo: FixedIn = { provider: 'github', fullName: 'acme/shop', htmlUrl: 'https://github.com/acme/shop', defaultBranch: 'main' }
  const fix = { branch: 'release/5', alsoOn: ['release/4'], commit: FIX, mainCommit: MAIN }

  test('the title says what to bring where; the evidence names the commit, the branches and each file with its line', () => {
    const item = workItemFor(fix, repo, [
      { path: 'src/refund.ts', line: 12, answer: 'missing' },
      { path: 'src/fee.ts', line: null, answer: 'unclear' },
      { path: 'src/same.ts', line: 3, answer: 'there' },
    ])
    expect(CreateWorkItemBody.safeParse(item).success).toBe(true)
    expect(item).toMatchObject({ title: 'Bring fix abc1234 from release/5 to main', type: 'bug' })
    const { purpose, acceptance } = item.description!
    expect(purpose).toBe(
      [
        `Commit [abc1234](https://github.com/acme/shop/commit/${FIX}) of \`acme/shop\` changed \`release/5\`, \`release/4\`. \`main\` does not have the change as of commit [def5678](https://github.com/acme/shop/commit/${MAIN}).`,
        '',
        'Compared with `main`:',
        '',
        `- \`src/refund.ts\`, line 12 ([open](https://github.com/acme/shop/blob/${FIX}/src/refund.ts#L12)): not there`,
        `- \`src/fee.ts\` ([open](https://github.com/acme/shop/blob/${FIX}/src/fee.ts)): different there, please look`,
      ].join('\n'),
    )
    expect(acceptance).toEqual(['main has the change of commit abc1234, or a person wrote down why it does not need it.'])
  })

  test('the longest branch and names, many files, and a host without pages stay a work item that can be made', () => {
    const long = { ...fix, branch: '😀'.repeat(120), alsoOn: Array.from({ length: 5 }, (_, i) => `${'b'.repeat(250)}${i}`) }
    const item = workItemFor(long, { ...repo, htmlUrl: null, defaultBranch: null }, Array.from({ length: 60 }, (_, i) => ({ path: `src/${'a`b '.repeat(40)}${i}.ts`, line: i + 1, answer: 'missing' as const })))
    const parsed = CreateWorkItemBody.safeParse(item)
    expect(parsed.error?.issues ?? []).toEqual([])
    expect([...item.title].length).toBeLessThanOrEqual(WORK_ITEM_LIMITS.titleChars)
    expect(item.description!.purpose).toContain('- and 40 more files')
    expect(item.description!.purpose).not.toContain('https://')
  })

  test('long paths in Japanese: the links go first, then the last files, so that the item can be made', () => {
    const made = (folder: number) => {
      const item = workItemFor(fix, repo, Array.from({ length: 30 }, (_, i) => ({ path: `src/${'画面'.repeat(folder)}/${i}.ts`, line: i + 1, answer: 'missing' as const })))
      expect(CreateWorkItemBody.safeParse(item).error?.issues ?? []).toEqual([])
      const { purpose = '' } = item.description!
      return { links: purpose.split('[open]').length - 1, files: purpose.split(': not there').length - 1, more: /and (\d+) more/.exec(purpose)?.[1] }
    }
    expect(made(10)).toEqual({ links: 20, files: 20, more: '10' })
    expect(made(60)).toEqual({ links: 0, files: 20, more: '10' })
    expect(made(300)).toEqual({ links: 0, files: 5, more: '25' })
    expect(made(1500)).toEqual({ links: 0, files: 1, more: '29' })
  })
})

describe('filesOf', () => {
  test('each file once, with the place that is missing before one that cannot be told, and the missing files first', () => {
    const place = (path: string, line: number | null, answer: AnsweredPlace['answer']): AnsweredPlace => ({ path, line, answer, gone: [], came: [], before: [], after: [] })
    expect(filesOf([place('a.ts', 1, 'there'), place('b.ts', 2, 'unclear'), place('c.ts', 3, 'there'), place('c.ts', 9, 'missing'), place('b.ts', 5, 'there')])).toEqual([
      { path: 'c.ts', line: 9, answer: 'missing' },
      { path: 'b.ts', line: 2, answer: 'unclear' },
      { path: 'a.ts', line: 1, answer: 'there' },
    ])
  })
})

test('a job with a payload that is not one of ours does nothing', () => {
  const ids = { projectId: '00000000-0000-4000-8000-000000000001', repositoryId: '00000000-0000-4000-8000-000000000002' }
  expect(releaseFixPayloadOf({ ...ids, branch: 'release/5', before: FIX, after: FIX, made: false })).toEqual({ ...ids, branch: 'release/5', before: FIX, after: FIX, made: false })
  // a job of before this version
  expect(releaseFixPayloadOf({ ...ids, branch: 'release/5', before: FIX })).toEqual({ ...ids, branch: 'release/5', before: FIX, after: null, made: false })
  expect(releaseFixPayloadOf(ids)).toEqual({ ...ids, branch: null, before: null, after: null, made: false })
  for (const bad of [{ projectId: 'x' }, { repositoryId: 5 }, { branch: '' }, { branch: 'x'.repeat(256) }, { before: 'main' }, { before: 7 }, { after: 'main' }, { made: 1 }]) expect(releaseFixPayloadOf({ ...ids, ...bad })).toBeNull()
})

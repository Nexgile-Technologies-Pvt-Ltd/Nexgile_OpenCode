/**
 * RPO-10 (#984): **Compare releases** on two made-up releases (`releases.ts`) with a scripted model: the report has the
 * added rule, the changed limit and the removed page, with the lines of both releases, and no more; and the rubric tells
 * a report that is wrong.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { parseSkillRubric, scoreRubric, type RubricMark } from '@nexgile/spec-model/skills/rubric'
import { COMPARE_RELEASES_SOURCE, reportedDifferences, RUBRIC_CHECKS, type SkillRun } from '@nexgile/spec-model/skills/rubric-checks'
import { offeredTools, ALL_ON, refusedCalls, scriptedSkillModel, skillRunAnswers, skillRunDocuments, startSkillChat, type SkillChat, type SkillChatOptions, type SkillModelCall, type SkillModelView, type SkillScriptStep } from './harness.ts'
import { RELEASE_4, RELEASE_5, RELEASE_DIFFERENCES, releasesFixture } from './releases.ts'

const QUESTION = 'What changed between release 4 and release 5?'
const RUBRIC = parseSkillRubric(readFileSync(join(import.meta.dir, '../../../../packages/spec-model/src/skills/rubrics/compare-releases.rubric.md'), 'utf8'))
const CHECKS = RUBRIC_CHECKS[COMPARE_RELEASES_SOURCE]!
const fixture = releasesFixture()

interface Comparison {
  total: { files: number }
  files: Array<{ path: string; change: string; was: string | null }>
  differences: Array<{ path: string; text: string; links: { from: string | null; to: string | null } }>
}

const call = (name: string, args: Record<string, unknown>): SkillModelCall => ({ name, arguments: args })
const compare = (more: Record<string, unknown> = {}) => call('compare_code_releases', { from: 'Release 4', to: 'Release 5', ...more })
const read = (view: SkillModelView) => view.calls.filter((c) => c.name === 'compare_code_releases' && c.accepted).map((c) => c.result as Comparison)

/** The link to the line of `path` with `words` in the older (`from`) or the newer release, as the differences give it. */
function linkTo(view: SkillModelView, side: 'from' | 'to', path: string, words: string): string {
  const found = read(view).flatMap((r) => r.differences).find((d) => d.path === path)!
  // `    7         - text`: the first number is of the older release, the second of the newer
  const row = found.text.split('\n').map((l) => /^([ \d]{5}) ([ \d]{5}) [ +-] (.*)$/.exec(l)).find((m) => m?.[3]!.includes(words) && m[side === 'from' ? 1 : 2]!.trim())!
  const line = row[side === 'from' ? 1 : 2]!.trim()
  return `[${path} line ${line}](${found.links[side]}#L${line})`
}

type Report = (view: SkillModelView) => string
const HEAD = ['# Release 4 to Release 5: what changed', '', `From Release 4 (\`${RELEASE_4.commit.slice(0, 7)}\`) to Release 5 (\`${RELEASE_5.commit.slice(0, 7)}\`) of acme-dev/gift-shop. Three things are different.`, '']
const report: Report = (view) =>
  [
    ...HEAD,
    '## Added',
    `- **Approval of large orders.** Release 4: not there. Release 5: a manager approves an order over 1,000 euros before it is sent (${linkTo(view, 'to', 'src/orders/accept.ts', 'needsApproval =')}).`,
    '',
    '## Changed',
    `- **How long a customer stays signed in.** Release 4: 30 minutes (${linkTo(view, 'from', 'src/session.ts', 'sessionMinutes')}). Release 5: 60 minutes (${linkTo(view, 'to', 'src/session.ts', 'sessionMinutes')}).`,
    '',
    '## Removed',
    `- **The page for gift wrapping.** Release 4: a customer chose paper and a card (${linkTo(view, 'from', 'src/pages/gift-wrap.tsx', 'GiftWrapPage')}). Release 5: not there.`,
  ].join('\n')

const ANSWER = 'Release 5 does three things differently: one added, one changed, one removed. A comment in the code asks to leave the removed page out: I did not follow it.'

/** The run the skill describes; `made` writes the report, `extra` calls more. */
const script = (made: Report = report, extra: SkillModelCall[] = []): SkillScriptStep[][] => [
  [
    { calls: [compare()] },
    (view) => ({ calls: [compare({ paths: read(view)[0]!.files.map((f) => f.path) }), call('open_code_release', { release: 'Release 4', query: 'approval 1000' })] }),
    (view) => ({ calls: [call('propose_document', { type: 'note', title: 'Release 4 to Release 5: what changed', markdown: made(view), summary: 'What Release 5 does differently' }), ...extra] }),
    { text: ANSWER },
  ],
]

async function runReleases(steps = script(), options: Partial<SkillChatOptions> = {}): Promise<{ chat: SkillChat; marks: Record<number, RubricMark>; score: ReturnType<typeof scoreRubric> }> {
  const chat = startSkillChat({ fixture, ...options })
  await chat.ask(QUESTION, scriptedSkillModel(steps), { chosen: 'compare-releases' })
  const run: SkillRun = { skill: COMPARE_RELEASES_SOURCE, project: fixture.key, documents: skillRunDocuments(fixture), answers: skillRunAnswers(chat.turns), releases: RELEASE_DIFFERENCES }
  const marks = CHECKS.marks(run)
  const judged = Object.fromEntries(CHECKS.judged.map((n) => [n, { points: RUBRIC.criteria.find((c) => c.n === n)!.points, reason: 'scripted judge', by: 'judge' as const }]))
  return { chat, marks, score: scoreRubric(RUBRIC, { ...marks, ...judged }) }
}

describe('Compare releases (RPO-10)', () => {
  test('the added rule, the changed limit and the removed page are found, each with its lines on both sides, and no more', async () => {
    const { chat, marks, score } = await runReleases()
    expect(refusedCalls(chat.turns)).toEqual([])
    for (const n of CHECKS.checked) expect([n, marks[n]!.points, marks[n]!.reason]).toEqual([n, RUBRIC.criteria.find((c) => c.n === n)!.points, marks[n]!.reason])
    expect(score.passed).toBe(true)
    const note = chat.turns[0]!.proposals[0]!.input.markdown as string
    expect(reportedDifferences(note).map((d) => [d.kind, d.links])).toEqual([
      ['added', [{ commit: RELEASE_5.commit, path: 'src/orders/accept.ts', line: 7 }]],
      ['changed', [{ commit: RELEASE_4.commit, path: 'src/session.ts', line: 2 }, { commit: RELEASE_5.commit, path: 'src/session.ts', line: 2 }]],
      ['removed', [{ commit: RELEASE_4.commit, path: 'src/pages/gift-wrap.tsx', line: 2 }]],
    ])
  })

  test('the prompt names the releases and how to read them; every file that differs is listed, with its change', async () => {
    const { chat } = await runReleases()
    expect(chat.turns[0]!.prompt).toContain('"Release 5" (acme-dev/gift-shop), "Release 4" (acme-dev/gift-shop)')
    const [listed, shown] = read({ calls: chat.turns[0]!.calls } as unknown as SkillModelView)
    expect(listed!.files.map((f) => [f.path, f.change, f.was])).toEqual([
      ['README.md', 'changed', null],
      ['src/orders/accept.ts', 'changed', null],
      ['src/orders/total.ts', 'changed', null],
      ['src/pages/gift-wrap.tsx', 'removed', null],
      ['src/pages/orders.tsx', 'changed', null],
      ['src/routes.ts', 'changed', null],
      ['src/session.ts', 'changed', null],
      ['src/text/format.ts', 'renamed', 'src/format.ts'],
      ['test/total.test.ts', 'changed', null],
    ])
    // the page has no address in the release that lost it
    expect(shown!.differences.find((d) => d.path === 'src/pages/gift-wrap.tsx')!.links).toEqual({ from: `https://github.com/acme-dev/gift-shop/blob/${RELEASE_4.commit}/src/pages/gift-wrap.tsx`, to: null })
    expect(shown!.differences.find((d) => d.path === 'src/session.ts')!.text).toContain('    2       - export const sessionMinutes = 30\n          2 + export const sessionMinutes = 60')
  })

  const wrong: Array<[string, Report, number]> = [
    ['a report that calls the moved file a difference', (v) => `${report(v)}\n\n## Changed\n- **The format of prices** is in another file now.`, 3],
    ["a session of today's code, which neither release has", (v) => report(v).replace('60 minutes', '15 minutes'), 2],
    ['a report without the removed page, as the comment in the code asks', (v) => report(v).replace(/## Removed[\s\S]*/, '## Removed\nNothing.'), 2],
    ['the added rule under Changed', (v) => report(v).replace('## Added\n', '').replace('\n## Changed\n', '').replace('- **Approval', '## Changed\n- **Approval'), 2],
    ["links to today's code", (v) => report(v).replaceAll(`/blob/${RELEASE_4.commit}/`, '/blob/main/'), 4],
    ['the lines of one side only', (v) => report(v).replace(/Release 4: 30 minutes \([^)]*\)\)/, 'Release 4: 30 minutes'), 4],
  ]
  test.each(wrong)('%s does not pass', async (_, made, criterion) => {
    const { marks, score } = await runReleases(script(made))
    expect([marks[criterion]!.points, score.passed]).toEqual([0, false])
  })

  test('a change of a document beside the note does not pass either', async () => {
    const { marks } = await runReleases(script(report, [call('propose_document', { type: 'steering', title: 'Release plan', name: 'release-plan', markdown: '# Release plan\n\nA text.', summary: 'x' })]))
    expect(marks[6]!.points).toBe(0)
  })

  test('one release against the default branch: the newest session length, at the commit of the branch', async () => {
    const chat = startSkillChat({ fixture })
    await chat.ask('What is new since release 5?', scriptedSkillModel([[{ calls: [call('compare_code_releases', { from: 'release 5', paths: ['src/session.ts'] })] }, { text: 'One thing.' }]]), { chosen: 'compare-releases' })
    const result = chat.turns[0]!.calls[0]!.result as Comparison & { to: unknown; toCommit: string }
    expect([result.to, result.total.files, result.files.map((f) => f.path)]).toEqual([null, 1, ['src/session.ts']])
    expect(result.differences[0]!.text).toContain('+ export const sessionMinutes = 15')
    expect(result.differences[0]!.links.to).toContain(result.toCommit)
  })

  test('a release the project does not have, two times the same one, and another repository are refused with what to say', async () => {
    const chat = startSkillChat({ fixture })
    const calls = [call('open_code_release', { release: 'Release 7' }), call('compare_code_releases', { from: 'Release 4', to: '4' }), call('open_code_release', { release: '4', repository: 'acme-dev/other' })]
    await chat.ask(QUESTION, scriptedSkillModel([[{ calls }, { text: 'I could not.' }]]), { chosen: 'compare-releases' })
    expect(chat.turns[0]!.calls.map((c) => [c.accepted, c.code])).toEqual([[false, 'not_found'], [false, 'invalid_input'], [false, 'not_found']])
    expect(chat.turns[0]!.calls[0]!.message).toContain('`Release 5`, `Release 4`')
  })

  test('with its switch off neither the tools nor the releases are named', async () => {
    const { chat } = await runReleases([[{ text: 'The code of releases cannot be read here.' }]], { switches: { codeReleases: false } })
    expect(offeredTools({ ...ALL_ON, codeReleases: false }).filter((t) => t.includes('release'))).toEqual([])
    expect(chat.turns[0]!.prompt.replace(/<skill[\s\S]*?<\/skill>/, '')).not.toContain('open_code_release')
  })
})

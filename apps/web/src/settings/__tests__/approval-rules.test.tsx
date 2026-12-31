/** PRQ-9: what the cards about approving by a rule say and send. The page with a server behind it is in apps/web/e2e/approval-rules.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { TFunction } from 'i18next'
import { APPROVAL_DECIDED, APPROVAL_STATES, APPROVAL_WHYS, PlatformApiError, REVIEW_APPROVAL_ROUTES, type ApprovalRecord, type ApprovalRule, type ApprovalsOverview, type ApprovalWhy } from '@nexgile/platform-client'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { ApprovalRecordBody } from '../pages/automatic-review/ApprovalRecordDialog'
import { ApprovalsCard } from '../pages/automatic-review/ApprovalsCard'
import {
  approvalProblem, askedRecord, changedConditions, conditionsOfForm, countWords, decidedWords, hasApproved, newRuleForm, rebasedRuleForm, requestWords, ruleFormOf, ruleProblems, ruleState, ruleText, STATE_KEYS, stateOfForm, whyWords, type RuleForm,
} from '../pages/automatic-review/approval-model'

const t = en as unknown as TFunction
const ID = '00000000-0000-4000-8000-0000000000b1'
const NONE = { would: 0, approved: 0, agreed: 0, differed: 0, open: 0 }
const ruleOf = ({ counts, ...over }: Partial<Omit<ApprovalRule, 'counts'>> & { counts?: Partial<typeof NONE> } = {}): ApprovalRule => ({
  id: ID, repository: { id: ID, fullName: 'acme/shop-demo', provider: 'github', isReviewed: true }, paths: ['docs/**'], maxLines: 50, authors: [], checks: [], maxPerDay: 10, state: 'watch', version: 3, watchSince: '2026-12-26T09:00:00.000Z', watchDay: 6,
  approvesFrom: '2027-01-09T09:00:00.000Z', approvesSince: null, waitsFor: 'days', counts: { ...NONE, ...counts }, ownPullRequests: 0, createdBy: { name: 'Olivia Owner' }, changedBy: null, changedAt: '2026-12-26T09:00:00.000Z', ...over,
})
const recordOf = (over: Partial<ApprovalRecord> = {}): ApprovalRecord => ({
  id: ID, ruleId: ID, rule: { paths: ['docs/**'], maxLines: 50, authors: [], checks: [], maxPerDay: 10 }, repository: { id: ID, fullName: 'acme/shop-demo', provider: 'github' }, number: 12, title: 'Guide', url: 'https://github.com/acme/shop-demo/pull/12', commit: 'a'.repeat(40),
  state: 'would', why: null, about: null, files: 1, lines: 3, findings: null, checks: null, hostSays: null, givenAt: null, takenAt: null, takenBy: null, decided: null, decidedHow: null, isOld: false, createdAt: '2026-12-31T09:00:00.000Z', mayTakeBack: false, ...over,
})
const refusal = (reason: string, status = 409, code = 'conflict') => new PlatformApiError({ status, code: code as never, message: 'no', details: { reason } } as never)

describe('a rule in one line', () => {
  test('names its files, its lines and that checks are green, as in the picture', () => {
    expect(ruleText(ruleOf(), 'en', t)).toBe('Only docs/**, up to 50 lines, checks green')
    expect(ruleText(ruleOf({ paths: ['a', 'b', 'c', 'd', 'e'], maxLines: 1 }), 'en', t)).toBe('Only a, b, c and 2 more, up to 1 line, checks green')
  })
  test('what somebody typed stays what they typed', () => {
    const paths = ['{{lines}}/**', '<b>', 'חוברת/**']
    expect(ruleText(ruleOf({ paths }), 'en', t)).toBe('Only {{lines}}/**, <b>, \u2068חוברת/**\u2069, up to 50 lines, checks green')
  })
  test('says how it stands', () => {
    const words = (over: Partial<ApprovalRule>) => { const { tone, words: said } = ruleState(ruleOf(over), 'en', t); return `${tone}: ${said}` }
    expect(words({})).toBe('watches: Watches, day 6')
    expect(words({ watchDay: 15, waitsFor: null })).toBe('ready: Watched for 14 days')
    expect(words({ watchDay: 15, waitsFor: 'lock' })).toBe('watches: Watched for 14 days')
    expect(words({ state: 'approve', watchDay: 40, waitsFor: null })).toBe('approves: Approves')
    expect(words({ state: 'off' })).toBe('off: Off')
  })
  test('and what came of it', () => {
    const words = (counts: Partial<typeof NONE>, isUnderWould = true) => { const { main, differed } = countWords(ruleOf({ counts }), isUnderWould, 'en', t); return [main, ...(differed ? [differed] : [])] }
    expect(words({ would: 11, agreed: 11 })).toEqual(['11 approved, people agreed 11 times'])
    expect(words({ would: 11, agreed: 1, differed: 1 }, false)).toEqual(['Would have approved 11, people agreed 1 time', 'People decided otherwise 1 time.'])
    expect(words({ would: 2, open: 2 })).toEqual(['2 approved, people have not decided yet'])
    expect(words({ approved: 3, would: 1_200, differed: 2 }, false)).toEqual(['3 approved, and 1,200 while it watched', 'People decided otherwise 2 times.'])
    expect(words({ approved: 3, agreed: 3 }, false)).toEqual(['3 approved, people agreed 3 times'])
    expect(words({})).toEqual(['Nothing yet'])
    expect([hasApproved([ruleOf()]), hasApproved([ruleOf(), ruleOf({ state: 'approve' })]), hasApproved([ruleOf({ counts: { approved: 1 } })])]).toEqual([false, true, true])
  })
})

describe('the form of a rule', () => {
  const form = (over: Partial<RuleForm> = {}): RuleForm => ({ ...newRuleForm(ID), paths: 'docs/**', ...over })
  const problems = (over: Partial<RuleForm>) => Object.fromEntries(Object.entries(ruleProblems(form(over), 'en')).map(([field, p]) => [field, en(p.key, p.values)]))

  test('sends what the platform takes', () => {
    const sent = conditionsOfForm(form({ paths: ' docs/** \r\n\n*.md\ndocs/**', maxLines: ' 49 ', authors: 'mia', checks: 'build, linux\nlint' }))
    expect(sent).toEqual({ paths: ['docs/**', '*.md'], maxLines: 49, authors: ['mia'], checks: ['build, linux', 'lint'], maxPerDay: 10 })
    expect(REVIEW_APPROVAL_ROUTES['reviews.approvals.rules.create'].body!.safeParse({ ...sent, repositoryId: ID }).success).toBe(true)
  })
  test('says what is wrong before it is sent', () => {
    expect(problems({})).toEqual({})
    expect(problems({ repositoryId: '', paths: ' \n ', maxLines: '0', maxPerDay: '101' })).toEqual({
      repositoryId: 'Choose a repository.', paths: 'Name at least one file or folder.', maxLines: 'Write a whole number from 1 to 500.', maxPerDay: 'Write a whole number from 1 to 100.',
    })
    for (const maxLines of ['', '-1', '5.5', '1e2', '501', '٥٠']) expect(Object.keys(problems({ maxLines }))).toEqual(['maxLines'])
    expect(problems({ checks: Array.from({ length: 51 }, (_, i) => `c${i}`).join('\n') })).toEqual({ checks: 'At most 50 lines.' })
    expect(problems({ paths: 'x'.repeat(201) }).paths).toContain('is too long')
    expect(problems({ paths: 'x'.repeat(200), checks: 'y'.repeat(300) })).toEqual({})
  })
  test('another condition watches first, whatever was chosen', () => {
    const rule = ruleOf({ state: 'approve', watchDay: 40, waitsFor: null })
    const as = (over: Partial<RuleForm>) => ({ ...ruleFormOf(rule), ...over })
    expect(changedConditions(as({}), rule)).toEqual({})
    expect(stateOfForm(as({}), rule)).toBe('approve')
    expect(changedConditions(as({ maxLines: '51', checks: 'build' }), rule)).toEqual({ maxLines: 51, checks: ['build'] })
    expect(stateOfForm(as({ maxLines: '51' }), rule)).toBe('watch')
    expect(stateOfForm(as({ maxLines: '51', state: 'off' }), rule)).toBe('off')
    // an empty line more is no other condition
    expect(changedConditions(as({ paths: 'docs/**\n\n' }), rule)).toEqual({})
  })
  test('keeps what this person changed when somebody else saved meanwhile, and takes the rest from them', () => {
    const [before, now] = [ruleOf(), ruleOf({ maxPerDay: 4, paths: ['*.md'], version: 4 })]
    expect(rebasedRuleForm({ ...ruleFormOf(before), maxLines: '20' }, before, now)).toEqual({ ...ruleFormOf(now), maxLines: '20' })
  })
})

describe('an entry of the record', () => {
  const ABOUT: Partial<Record<ApprovalWhy, string>> = { lines: '312', many_files: '51' }
  test('every reason has its words, with and without what it is about', () => {
    const seen = new Set<string>()
    for (const why of APPROVAL_WHYS) {
      const whole = whyWords(recordOf({ why, about: ABOUT[why] ?? 'Docs/a.md', takenBy: { name: 'Eddie Editor' } }), 'GitHub', 'en', t)!
      const bare = whyWords(recordOf({ why }), 'GitHub', 'en', t)!
      for (const words of [whole, bare]) expect([why, words, /^[A-Z\d“].*\.$/s.test(words), /\{\{|web\.settings/.test(words)]).toEqual([why, words, true, false])
      expect(bare).not.toMatch(/ {2}|^ | \./)
      seen.add(whole)
    }
    expect(seen.size).toBeGreaterThan(APPROVAL_WHYS.length - 4)
    expect(whyWords(recordOf({ why: 'lines', about: '1312' }), 'GitHub', 'en', t)).toBe('It changes 1,312 lines, more than the rule allows.')
    expect(whyWords(recordOf({ why: 'path', about: 'src/{{host}}.ts' }), 'GitHub', 'en', t)).toBe('src/{{host}}.ts is not among the rule’s files.')
    expect(whyWords(recordOf({ why: 'taken_back', takenBy: { name: 'Eddie Editor' } }), 'GitHub', 'en', t)).toBe('Eddie Editor took it back.')
    expect(whyWords(recordOf(), 'GitHub', 'en', t)).toBeNull()
    // a platform that is newer than this page
    expect(whyWords(recordOf({ why: 'moon_is_full' as never }), 'GitHub', 'en', t)).toBeNull()
  })
  test('every state and every decision has its words', () => {
    expect(APPROVAL_STATES.map((s) => en(STATE_KEYS[s]))).toEqual(['Waits', 'Left to a person', 'Would have been approved', 'Is being approved', 'Approved', 'Refused', 'Is being taken back', 'Taken back'])
    expect(APPROVAL_DECIDED.map((decidedHow) => decidedWords(recordOf({ decidedHow }), t))).toEqual(['Merged it', 'Closed it without merging', 'Asked for changes', 'Took the approval back'])
    // said once
    expect(decidedWords(recordOf({ decidedHow: 'taken_back', why: 'taken_back' }), t)).toBeNull()
    expect(decidedWords(recordOf({ isOld: true }), t)).toBe('A newer commit came first')
    expect(decidedWords(recordOf({ isOld: true, why: 'new_commit' }), t)).toBeNull()
  })
  test('is called as its host calls it', () => {
    expect(requestWords(recordOf(), t)).toBe('Pull request #12 in shop-demo')
    expect(requestWords(recordOf({ url: null, repository: { id: ID, fullName: 'group/sub/shop', provider: 'gitlab' } }), t)).toBe('Merge request !12 in shop')
    expect(requestWords(recordOf({ url: null, repository: { id: ID, fullName: 'org/repo', provider: 'azure_devops' } }), t)).toBe('Pull request !12 in repo')
  })
  test('in full: the host in its own words, and that no rule gave it', () => {
    const html = render(<ApprovalRecordBody record={recordOf({ state: 'refused', why: 'host_refused', hostSays: '<b>At least two people.</b>', rule: null })} />)
    expect(textOf(html)).toContain('GitHub said')
    expect(html).toContain('&lt;b&gt;At least two people.')
    expect(html).toContain('No rule gave this approval.')
    const whole = textOf(render(<ApprovalRecordBody record={recordOf({ rule: { paths: ['a', 'b', 'c', 'd'], maxLines: 5, authors: ['mia', '<i>'], checks: ['build'], maxPerDay: 3 }, checks: [{ name: 'build', state: 'failed' }], findings: { must: 1, should: 0, note: 2, solved: 0, closed: 0 } })} />))
    for (const words of ['up to 5 lines, checks green', 'Only of mia, <i>', 'With the checks build', 'At most 3 a day', 'build: failed', 'Must be fixed: 1. Should be fixed: 0. Notes: 2.', '3 lines in 1 file', 'Not decided yet']) expect(whole).toContain(words)
  })
  test('the address of one', () => {
    expect(askedRecord(`${ID}:12`)).toEqual({ repositoryId: ID, number: 12 })
    for (const text of ['', ID, `${ID}:0`, `${ID}:12345678901`, `x${ID}:1`, `${ID}:1:2`, 'acme:12']) expect(askedRecord(text)).toBeNull()
  })
})

describe('the card', () => {
  const overview = (over: Partial<ApprovalsOverview> = {}): ApprovalsOverview => ({ lock: { isOpen: false, changedBy: null, changedAt: null }, may: { openLock: false, closeLock: false, changeRules: false, takeBack: false }, rules: [ruleOf({ counts: { would: 11, agreed: 11 } })], records: 11, ...over })
  const show = (o: ApprovalsOverview, canAdd = true) => render(<ApprovalsCard overview={o} canAdd={canAdd} onLock={() => {}} onAdd={() => {}} onChange={() => {}} />)
  test('says what the picture says, and whoever only reads has nothing to press', () => {
    const html = show(overview())
    for (const words of ['Approve by rule', 'Locked: agents never approve', 'A new rule watches for 14 days first.', 'Would have', 'Watches, day 6', '11 approved, people agreed 11 times']) expect(textOf(html)).toContain(words)
    expect(html).not.toContain('<button')
  })
  test('an admin changes rules and cannot open the lock; an owner opens it', () => {
    const admin = show(overview({ may: { openLock: false, closeLock: true, changeRules: true, takeBack: true } }))
    expect(admin).toContain('data-approval-add')
    expect(admin).toContain('data-approval-change')
    expect(admin).not.toContain('data-approvals-turn')
    expect(show(overview({ may: { openLock: true, closeLock: true, changeRules: true, takeBack: true } }))).toContain('data-approvals-turn="open"')
    expect(show(overview({ lock: { isOpen: true, changedBy: null, changedAt: null }, may: { openLock: false, closeLock: true, changeRules: true, takeBack: true } }))).toContain('data-approvals-turn="close"')
  })
  test('says of a rule what cannot work: a repository without reviews, and what our own account wrote', () => {
    const text = textOf(show(overview({ rules: [ruleOf({ ownPullRequests: 3, repository: { id: ID, fullName: 'acme/shop', provider: 'github', isReviewed: false } })] })))
    expect(text).toContain('Its pull requests are not reviewed now, so nothing is approved.')
    expect(text).toContain('3 pull requests were left out because Nexgile’s own account wrote them, or an agent with it. No rule can approve those.')
  })
  test('nothing there yet: what to do first', () => {
    const may = { openLock: true, closeLock: true, changeRules: true, takeBack: true }
    expect(textOf(show(overview({ rules: [], may }), false))).toContain('Switch on the automatic review of a repository first.')
    expect(textOf(show(overview({ rules: [], may })))).toContain('A rule names the files')
  })
})

describe('a refusal', () => {
  test('of each kind has its words', () => {
    const words = (error: unknown) => { const { key, values } = approvalProblem(error); return en(key, values) }
    expect(['changed_meanwhile', 'locked', 'still_watching', 'rule_exists', 'too_many_rules', 'not_standing', 'host_not_supported'].map((reason) => words(refusal(reason)))).toEqual([
      'Somebody else saved this rule in the meantime. What you see now is theirs, with your changes on top. Look at it, and save once more.', 'The lock is closed, so no rule may approve.', 'The rule has to watch for 14 days first.',
      'This repository has a rule with the same conditions already.', 'There are 100 rules already. Delete one first.', 'This approval does not stand any more.', en('web.settings.review.refused.host'),
    ])
    expect(words(refusal('', 404, 'not_found'))).toBe('It is not there any more.')
    expect(approvalProblem(refusal('something_new')).reason).toBeUndefined()
    expect(approvalProblem(new PlatformApiError({ status: 401, code: 'reauth_required' as never, message: 'no', details: {} } as never)).silent).toBe(true)
  })
})

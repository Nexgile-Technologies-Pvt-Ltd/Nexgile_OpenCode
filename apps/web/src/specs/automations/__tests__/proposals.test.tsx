/**
 * LRN-5: the box **The agents learned something**, read directly (`proposals-model.ts`) and through the rendered card with the real English
 * strings: the sentence with the numbers, the lines with their words, who gets which buttons, what became of a proposal, where it comes from
 * and what a refusal says. The browser test (`specs-skill-proposals.e2e.ts`) uses the box as a person does.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, LEARNING_PLACE_EVENTS, LEARNING_PLACE_KINDS, SKILL_PROPOSAL_HINDERS, SKILL_PROPOSAL_KINDS, type SkillProposal, type SkillProposalSummary, type SkillTry } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import {
  acceptWords, afterRead, allLines, answerProblemKey, answersThere, canTry, decidedWords, decideProblem, EVENT_KEYS, helpedWords, hinderWords, lineGroups, placeLink, proposalOfSheet, sawWords, scheduleWords, subjectLink, titleOf, TITLE_KEYS, triedKey, TRY_HINDER_KEYS, waitingOf,
} from '../proposals-model'
import { ChangeLines, ProposalCard, type ActsProps } from '../ProposalParts'

const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const NOW = Date.parse('2026-12-28T12:00:00.000Z')
const AT = { orgSlug: 'acme-dev', projectKey: 'SHOP' }
const proposal = (over: Partial<SkillProposalSummary> = {}): SkillProposalSummary => ({
  id: id(1), kind: 'change_skill', name: 'Write requirements', skillId: id(11), automationId: null, saw: 'People asked to add what happens when something fails.',
  seen: [{ kind: 'chat', places: 8, of: 11 }], places: 8, people: 3, days: 4, forUser: null, state: 'waits', reason: null, decidedBy: null, decidedAt: null, createdAt: '2026-12-28T02:00:00.000Z',
  lines: [{ mark: 'added', text: 'For each requirement, write one criterion for the case that it fails.' }], linesLeft: 0, schedule: null, revision: 3, skillName: 'write-requirements', madeAutomationId: null,
  canAccept: true, hinder: null, recommended: { people: 0, byMe: false }, canRecommend: false, sentAt: null, canSend: false, goBackUntil: null, helped: null, ...over,
})
const nothing = async () => true
const acts = (over: Partial<ActsProps['proposals']> = {}): ActsProps['proposals'] => ({ busy: new Set(), problems: {}, accept: nothing, goBack: nothing, reject: nothing, recommend: nothing, send: nothing, ...over })
const card = (p: SkillProposalSummary, over: Partial<ActsProps> = {}) => render(<ProposalCard proposal={p} canDecide at={AT} now={NOW} proposals={acts()} {...over} />)
const buttons = (html: string): string[] => [...html.matchAll(/<(button|a)\b[^>]*aria-label="([^"]*)"/g)].map((m) => m[2]!.replaceAll('&quot;', '"'))
const refused = (code: string, details: Record<string, unknown> = {}, status = 409) => new PlatformApiError({ status, code: code as PlatformApiError['code'], message: code, details })

describe('the words of a proposal', () => {
  test('what the agent saw stands with the numbers that the server counted, for each kind of place', () => {
    expect(sawWords(proposal(), 'en', en)).toBe('People asked to add what happens when something fails. Seen in 8 of 11 shared chats.')
    expect(sawWords(proposal({ seen: [{ kind: 'chat', places: 1, of: 1 }, { kind: 'run', places: 1200, of: 3400 }] }), 'en', en)).toEndWith('Seen in 1 of 1 shared chat and 1,200 of 3,400 runs that failed or were sent back.')
    expect(sawWords(proposal({ seen: [] }), 'en', en)).toBe('People asked to add what happens when something fails.')
    for (const kind of LEARNING_PLACE_KINDS) expect(sawWords(proposal({ seen: [{ kind, places: 2, of: 5 }] }), 'en', en)).toContain('Seen in 2 of 5 ')
  })

  test('each kind has its title, and only a new automation has a time', () => {
    expect(SKILL_PROPOSAL_KINDS.map((kind) => titleOf(proposal({ kind }), en))).toEqual(['Skill "Write requirements"', 'New skill "Write requirements"', 'New automation "Write requirements"', 'Remove the skill "Write requirements"', 'Switch off the automation "Write requirements"'])
    expect(Object.keys(TITLE_KEYS)).toHaveLength(SKILL_PROPOSAL_KINDS.length)
    expect(scheduleWords(null, 'en', en)).toBeNull()
    expect(scheduleWords({ cron: '0 9 * * 1-5', timezone: 'Europe/Berlin' }, 'en', en)).toMatch(/^It would run: .*9:00.*\.$/)
  })

  test('whether it helped: seen again with its numbers, or not at all; nothing before something was read', () => {
    const at = '2026-12-28T02:00:00.000Z'
    expect(helpedWords(null, 'en', en)).toBeNull()
    expect(helpedWords({ at, seen: [] }, 'en', en)).toBeNull()
    expect(helpedWords({ at, seen: [{ kind: 'chat', places: 0, of: 0 }] }, 'en', en)).toBeNull()
    expect(helpedWords({ at, seen: [{ kind: 'chat', places: 1, of: 12 }, { kind: 'run', places: 0, of: 3 }] }, 'en', en)).toEqual({ isGone: false, text: 'Seen again since then: in 1 of 12 shared chats.' })
    expect(helpedWords({ at, seen: [{ kind: 'chat', places: 0, of: 12 }] }, 'en', en)).toEqual({ isGone: true, text: 'It helped: since then this was seen in 0 of 12 shared chats.' })
  })

  test('who decided and when, also when the account is gone', () => {
    const by = { name: 'Olivia Owner' }
    expect(decidedWords({ state: 'waits', decidedBy: null }, 'now', en)).toBeNull()
    expect((['accepted', 'rejected', 'taken_back'] as const).map((state) => decidedWords({ state, decidedBy: by }, '2 days ago', en))).toEqual(['Olivia Owner accepted it 2 days ago.', 'Olivia Owner rejected it 2 days ago.', 'Olivia Owner took it back 2 days ago. Everything is as it was before.'])
    expect((['accepted', 'rejected', 'taken_back'] as const).map((state) => decidedWords({ state, decidedBy: { name: null } }, '2 days ago', en))).toEqual(['It was accepted 2 days ago.', 'It was rejected 2 days ago.', 'It was taken back 2 days ago. Everything is as it was before.'])
  })
})

describe('the lines', () => {
  test('lines of one mark that follow each other are one group', () => {
    expect(lineGroups([])).toEqual([])
    expect(lineGroups([{ mark: 'taken_out', text: 'a' }, { mark: 'added', text: 'b' }, { mark: 'added', text: 'c' }, { mark: 'taken_out', text: 'd' }])).toEqual([{ mark: 'taken_out', lines: ['a'] }, { mark: 'added', lines: ['b', 'c'] }, { mark: 'taken_out', lines: ['d'] }])
  })

  test('each group says in words what happens to it; words that changed in a line are marked; text is text', () => {
    const html = render(<ChangeLines lines={[{ mark: 'taken_out', text: '- Write 3 criteria. <b>x</b>' }, { mark: 'added', text: '- Write 5 criteria. <b>x</b>' }]} left={2} />)
    const text = textOf(html)
    expect([text.indexOf('Taken out') >= 0, text.indexOf('Taken out') < text.indexOf('Added'), text.includes('And 2 more lines.'), html.includes('<b>x</b>')]).toEqual([true, true, true, false])
    expect(html.match(/<mark[^>]*>([^<]*)<\/mark>/g)?.map((m) => m.replace(/<[^>]*>/g, ''))).toEqual(['3', '5'])
    expect([/<del\b/.test(html), /<ins\b/.test(html)]).toEqual([true, true])
    expect(render(<ChangeLines lines={[]} />)).toBe('')
  })

  test('the sheet has every line: a list holds the first ones, and the others are worked out from the change', () => {
    const lines = Array.from({ length: 40 }, (_, n) => ({ mark: 'added' as const, text: `line ${n}` }))
    const text = Array.from({ length: 55 }, (_, n) => `line ${n}`).join('\n\n')
    const of = (over: Partial<SkillProposal>) => allLines({ lines, linesLeft: 15, ...over } as SkillProposal)
    const front = '---\nname: x\ndescription: y\n---\n'
    expect(of({ linesLeft: 0 })).toEqual(lines)
    expect(of({ change: { kind: 'new_skill', skillName: 'x', markdown: `${front}${text}\n` } }).map((l) => l.text)).toEqual(text.split('\n\n'))
    expect(of({ change: { kind: 'new_automation', instructions: text, schedule: { cron: '0 9 * * *', timezone: 'UTC' } } })).toHaveLength(55)
    expect(of({ change: { kind: 'change_skill', edits: [], fits: true, before: `${front}a\n`, after: `${front}a\n${text}\n` } })).toHaveLength(55)
    // decided, and the skill is another one now: its own words
    expect(of({ change: { kind: 'change_skill', edits: [{ find: 'a', put: `b\n${text}` }], fits: false, before: null, after: null } })).toHaveLength(57)
    expect(of({ change: { kind: 'remove_skill' } })).toEqual(lines)
  })
})

describe('what a person may do', () => {
  test('whoever decides gets Accept, the try and Reject, each with what it is about', () => {
    expect(buttons(card(proposal()))).toEqual(['Where does it come from?: Skill "Write requirements"', 'Accept: Skill "Write requirements"', 'Try it on 5 old chats: Skill "Write requirements"', 'Reject: Skill "Write requirements"'])
    const text = textOf(card(proposal()))
    for (const words of ['Skill "Write requirements"', 'Seen in 8 of 11 shared chats.', 'Added', 'For each requirement, write one criterion']) expect(text).toContain(words)
  })

  test('a Commenter recommends, a Viewer reads', () => {
    const p = proposal({ canAccept: false, hinder: 'no_right', canRecommend: true, recommended: { people: 2, byMe: false } })
    const html = card(p, { canDecide: false })
    expect(buttons(html)).toEqual(['Where does it come from?: Skill "Write requirements"', 'Recommend: Skill "Write requirements"'])
    expect([textOf(html).includes('2 people recommend it.'), textOf(html).includes('Whoever may change this in the project can accept it.')]).toEqual([true, true])
    expect(buttons(card(proposal({ ...p, recommended: { people: 1, byMe: true } }), { canDecide: false }))[1]).toBe('Take my recommendation back: Skill "Write requirements"')
    expect(buttons(card(proposal({ ...p, canRecommend: false }), { canDecide: false }))).toHaveLength(1)
  })

  test('an automation for one person is set up by that person, and sent to them by others, once', () => {
    const mine = proposal({ kind: 'new_automation', name: 'Morning summary', skillId: null, skillName: null, revision: null, forUser: { id: id(5), name: 'Adam Admin' }, schedule: { cron: '0 9 * * *', timezone: 'UTC' } })
    expect(buttons(card(mine)).slice(1)).toEqual(['Set it up for me: New automation "Morning summary"', 'Reject: New automation "Morning summary"'])
    const theirs = proposal({ ...mine, canAccept: false, hinder: 'not_yours', canSend: true, canRecommend: true })
    expect(buttons(card(theirs)).slice(1)).toEqual(['Send it to Adam Admin: New automation "Morning summary"', 'Reject: New automation "Morning summary"'])
    expect(textOf(card(theirs))).toContain('It is for Adam Admin, and only Adam Admin can set it up.')
    const sent = card(proposal({ ...theirs, canSend: false, canRecommend: false, sentAt: '2026-12-28T11:00:00.000Z' }))
    expect(textOf(sent)).toContain('Adam Admin was told, and only Adam Admin can set it up.')
    expect(buttons(sent).slice(1)).toEqual(['Reject: New automation "Morning summary"'])
    expect(acceptWords({ kind: 'new_automation', forUser: null }, en)).toBe('Set it up')
  })

  test('what cannot be accepted says why, and there is nothing to try', () => {
    for (const hinder of SKILL_PROPOSAL_HINDERS) expect(hinderWords(proposal({ hinder, forUser: { id: id(5), name: null } }), en)).toBeTruthy()
    expect(hinderWords(proposal(), en)).toBeNull()
    expect(hinderWords(proposal({ hinder: 'gone', kind: 'remove_automation' }), en)).toContain('automation is not there any more')
    for (const hinder of ['gone', 'no_longer_fits'] as const) {
      const html = card(proposal({ canAccept: false, hinder }))
      expect(buttons(html).slice(1)).toEqual(['Reject: Skill "Write requirements"'])
      expect(html).toContain(`data-proposal-hinder="${hinder}"`)
    }
    expect(SKILL_PROPOSAL_KINDS.filter((kind) => canTry(proposal({ kind }), true))).toEqual(['change_skill', 'new_skill', 'remove_skill'])
    expect([canTry(proposal(), false), canTry(proposal({ state: 'accepted' }), true)]).toEqual([false, false])
  })

  test('while a press is answered every button waits', () => {
    const html = card(proposal(), { proposals: acts({ busy: new Set([id(1)]) }) })
    expect(html.match(/<button[^>]*disabled/g)).toHaveLength(2)
  })

  test('a decided one says who and why, and goes back while the server says so', () => {
    const accepted = proposal({ state: 'accepted', canAccept: false, decidedBy: { id: id(2), name: 'Olivia Owner' }, decidedAt: '2026-12-28T11:59:00.000Z', goBackUntil: '2027-01-27T11:59:00.000Z', helped: { at: '2027-01-12T02:00:00.000Z', seen: [{ kind: 'chat', places: 1, of: 12 }] } })
    const html = card(accepted)
    for (const words of ['Olivia Owner accepted it', 'It goes back in one press until', 'Seen again since then: in 1 of 12 shared chats.']) expect(textOf(html)).toContain(words)
    expect(buttons(html).slice(1)).toEqual(['Go back: Skill "Write requirements"'])
    expect(html).toContain('/o/acme-dev/specs/SHOP/skills/write-requirements')
    expect(buttons(card({ ...accepted, goBackUntil: null }))).toHaveLength(1)
    const rejected = card(proposal({ state: 'rejected', canAccept: false, reason: 'We <i>do</i> that already.', decidedBy: { id: id(2), name: 'Olivia Owner' }, decidedAt: '2026-12-28T11:59:00.000Z' }))
    expect([textOf(rejected).includes('Reason: We <i>do</i> that already.'), rejected.includes('<i>')]).toEqual([true, false])
    expect(subjectLink(proposal({ kind: 'new_automation', madeAutomationId: id(9) }), AT)?.href).toBe(`/o/acme-dev/specs/SHOP/automations/${id(9)}`)
    expect(subjectLink(proposal({ skillName: null }), AT)).toBeNull()
  })
})

describe('the list', () => {
  const [a, b, c] = [proposal({ id: id(1) }), proposal({ id: id(2) }), proposal({ id: id(3) })]
  const done = (p: SkillProposalSummary) => ({ ...p, state: 'accepted' as const })
  test('what was decided here stays where it stood; what somebody else decided goes; a new one comes', () => {
    const ids = (list: SkillProposalSummary[]) => list.map((p) => p.id)
    expect(ids(afterRead([a, done(b), c], [a, c]))).toEqual([id(1), id(2), id(3)])
    expect(ids(afterRead([a, b, c], [a, c]))).toEqual([id(1), id(3)])
    expect(ids(afterRead([done(a), done(b)], [c]))).toEqual([id(1), id(2), id(3)])
    expect(ids(afterRead([a, done(c)], []))).toEqual([id(3)])
    // the same one is never there twice, and the answer of the server wins
    expect(afterRead([done(a)], [a])).toEqual([a])
    expect(waitingOf([a, done(b), c])).toBe(2)
  })

  test('the two sheets of a proposal are told from the others', () => {
    expect([proposalOfSheet(null), proposalOfSheet({ kind: 'item', id: 'SHOP-2' }), proposalOfSheet({ kind: 'proposal', id: id(1) }), proposalOfSheet({ kind: 'proposal-try', id: id(1) })]).toEqual([null, null, { id: id(1), isTry: false }, { id: id(1), isTry: true }])
  })
})

describe('where it comes from', () => {
  test('each kind of place opens where it is', () => {
    const link = (target: Parameters<typeof placeLink>[0]['target']) => placeLink({ target }, AT)
    const doc = { type: 'document' as const, documentId: id(20), threadId: null, suggestionId: null }
    expect(link({ type: 'item', itemKey: 'SHOP-4', shareId: id(41) })).toBe(`/o/acme-dev/specs/SHOP/items/SHOP-4#chat-${id(41)}`)
    expect(link({ type: 'run', automationId: id(3), runId: id(4) })).toBe(`/o/acme-dev/specs/SHOP/automations/runs/${id(4)}`)
    expect(link({ type: 'cloud_run', itemKey: 'SHOP-4' })).toBe('/o/acme-dev/specs/SHOP/items/SHOP-4')
    expect(link({ ...doc, kind: 'requirements', specSlug: 'checkout', name: null, threadId: id(21) })).toContain(`thread=${id(21)}`)
    expect(link({ ...doc, kind: 'feature', specSlug: null, name: 'cart', suggestionId: id(22) })).toBe(`/o/acme-dev/specs/SHOP/features/cart?suggestion=${id(22)}`)
    expect(link({ ...doc, kind: 'requirements', specSlug: null, name: null })).toBeNull()
    for (const event of LEARNING_PLACE_EVENTS) expect(en(EVENT_KEYS[event])).not.toBe(EVENT_KEYS[event])
  })
})

describe('what a refusal says', () => {
  const said = (error: unknown, kind: SkillProposalSummary['kind'] = 'change_skill') => {
    const problem = decideProblem(error, kind)
    return en(problem.key, problem.values)
  }
  test('who was first, and what is another thing now', () => {
    expect(said(refused('already_decided', { status: 'accepted', decidedByName: 'Adam Admin' }))).toBe('Adam Admin accepted it first.')
    expect(said(refused('already_decided', { status: 'rejected', decidedByName: null }))).toBe('Somebody rejected it first.')
    expect(said(refused('already_decided', { status: 'taken_back', decidedByName: 'Adam Admin' }))).toBe('Adam Admin took it back first.')
    expect(said(refused('stale_revision', { revision: 4 }))).toContain('Look at the lines again')
    for (const reason of ['being_decided', 'no_longer_fits', 'gone', 'name_taken', 'changed_since', 'too_late', 'not_accepted', 'can_accept', 'not_for_somebody', 'no_skill', 'no_questions']) {
      const words = said(refused('conflict', { reason }))
      expect([reason, words.startsWith('specs.'), words.includes('{{'), words.includes('went wrong')]).toEqual([reason, false, false, false])
    }
    expect(said(refused('conflict', { reason: 'too_late' }))).toContain('for 30 days')
  })
  test('the rest has the words of its page', () => {
    expect(said(refused('agent_not_ready', { reason: 'connection_failing' }))).toBe(en('specs.agent.errors.agentConnectionFailing'))
    expect(said(refused('limit_reached', { limit: 'skills_per_project' }), 'new_skill')).toContain('skills')
    expect(said(refused('limit_reached', { max: 50 }), 'new_automation')).toContain('automations')
    expect(said(refused('unavailable', {}, 503))).toBe(en('specs.project.errors.unavailable'))
  })
})

describe('a try', () => {
  const answer = (state: SkillTry['questions'][number]['now']['state'], errorCode: string | null = null) => ({ state, text: state === 'done' ? 'x' : null, errorCode })
  test('how many answers are there counts those that failed too, and a failed one says why', () => {
    const question = { no: 1, chat: null, question: null }
    expect(answersThere({ questions: [{ ...question, now: answer('done'), changed: answer('failed') }, { ...question, no: 2, now: answer('works'), changed: answer('waits') }] })).toEqual({ there: 2, of: 4 })
    // answers that cost nothing: nobody entered a price for the model; a try that has none cost nothing indeed
    const tried = (costUsd: number, startedBy: string | null, state: 'done' | 'failed' = 'done') =>
      en(triedKey({ costUsd, startedBy, questions: [{ ...question, now: answer(state), changed: answer('failed') }] }), { name: startedBy ?? '', when: 'today', cost: '$0.00' })
    expect([tried(0, 'Olivia'), tried(0, null)]).toEqual(['Olivia tried it today. What it cost is not known.', 'Tried today. What it cost is not known.'])
    expect([tried(0, 'Olivia', 'failed'), tried(0.2, null)]).toEqual(['Olivia tried it today. It cost $0.00.', 'Tried today. It cost $0.00.'])
    expect(answerProblemKey(answer('done'))).toBeNull()
    for (const code of [null, 'turn_failed', 'something_new', 'timeout']) expect(en(answerProblemKey(answer('failed', code))!)).not.toContain('specs.')
    for (const key of Object.values(TRY_HINDER_KEYS)) expect(en(key)).not.toBe(key)
  })
})

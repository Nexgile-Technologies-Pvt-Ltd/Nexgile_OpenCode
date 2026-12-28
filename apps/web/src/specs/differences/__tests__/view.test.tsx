/**
 * DFT-3: what the page of a difference says to whom, drawn with the English strings: the cards of the sides, the answers and what each
 * of them changes, what the agent thinks, and what stands there after an answer. Pressing, the keys and the focus run in the browser
 * (`e2e/specs/specs-differences.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { Difference } from '@nexgile/platform-client'
import { en, ORG_ID, PROJECT_ID, render, textOf } from '../../__tests__/fixtures'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { questionAbout } from '../ask-agent'
import { DifferenceView, resultWords, type DifferenceViewProps } from '../DifferenceView'
import { sinceWords, standingWords } from '../say'
import { SideCards } from '../SideCards'
import { code, design, difference, EDDIE, NOTHING, OLIVIA, requirement, VICTOR } from './fixtures'

const t = (key: string, values?: Record<string, unknown>) => en(key, values)
const client = { call: () => new Promise(() => {}), events: () => ({ close() {} }) } as unknown as SpecsClient
const org = { orgId: ORG_ID, slug: 'acme', guest: null } as unknown as DifferenceViewProps['org']
const view = (d: Difference, props: Partial<DifferenceViewProps> = {}) =>
  render(<DifferenceView client={client} org={org} project={{ id: PROJECT_ID, key: 'SHOP' }} difference={d} onChanged={() => {}} reload={async () => {}} {...props} />)
/** The part of the markup with this attribute, as text, each as often as it is there. */
const parts = (html: string, attribute: string, tag: string) => [...html.matchAll(new RegExp(`<${tag}[^>]*${attribute}[^>]*>(.*?)</${tag}>`, 'gs'))].map((m) => textOf(m[1]!))
const cards = (html: string) => parts(html, 'data-difference-side=', 'li')
const answers = (html: string) => parts(html, 'data-difference-answer=', 'li')
const AT = '2026-12-21T09:00:00.000Z'

test('the made-up differences are what the server answers', () => {
  expect(Difference.parse(difference())).toEqual(difference())
})

describe('the sides', () => {
  test('as the target picture has them: the place, the words, who wrote it, the odd one in words too', () => {
    const html = view(difference({ places: [requirement({ agreed: { by: OLIVIA, at: AT, others: 0 } }), design(), code()] }))
    const [first, second, third] = cards(html)
    expect(first).toStartWith('Requirement Agreed by Olivia Owner Open the place: Saved basket, 2.2 After 90 days without use, the shop empties the basket. Written by Olivia Owner, ')
    expect(second).toStartWith('Design Follows the requirement Open the place: Checkout service, Clearing job The nightly job removes baskets that were not used for 90 days . Written by Adam Admin, ')
    expect(third).toBe('Code Differs from both Open the place: jobs/clear-baskets.ts, line 14 const KEEP_DAYS = 60 Pull request 214 (opens in a new tab) by mia-member, "Smaller basket table"')
    expect(html.match(/data-difference-alone/g)).toHaveLength(1)
    expect([...html.matchAll(/<mark[^>]*>(.*?)<\/mark>/g)].map((m) => m[1])).toEqual(['90 days', '90 days', '60'])
    expect(html).toContain('data-difference-sides="3"')
  })

  test('code that they cannot open: no path, no line, no value, no name', () => {
    const hidden = code({ readable: false, says: null, value: null, code: null, since: null, by: null })
    const html = view(difference({ places: [requirement(), hidden], pullRequest: null, may: NOTHING }))
    expect(cards(html)[1]).toBe('Code Differs from the requirement It is in the code of a repository that you cannot open.')
    expect(html).not.toContain('KEEP_DAYS')
  })

  test('a side that says nothing, one that is gone, and lines of code', () => {
    const said = cards(render(<SideCards difference={difference({ places: [requirement({ gone: true, says: null }), design({ says: null, value: null, by: null, since: null }), code({ says: 'a = 1\nb = 60', code: { ...code().code!, lineTo: 15 } })], pullRequest: null })} />))
    expect(said[0]).toContain('No longer there Saved basket, 2.2 This place is no longer there.')
    expect(said[1]).toBe('Design Open the place: Checkout service, Clearing job The design says nothing about it.')
    expect(said[2]).toContain('jobs/clear-baskets.ts, lines 14 to 15')
  })

  test('words that look like markup stay words', () => {
    const html = view(difference({ places: [requirement({ says: '<img src=x onerror=alert(1)> 90 days' }), code({ says: 'if (a < b && c > 60) {}' })], pullRequest: { ...difference().pullRequest!, title: '<b>big</b>' } }))
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<b>big')
    expect(textOf(html)).toContain('<img src=x onerror=alert(1)>')
  })
})

describe('the answers', () => {
  test('each names the side and its value, says what has to change, and none is chosen before', () => {
    const html = view(difference())
    expect(answers(html)).toEqual([
      'The requirement: 90 days 1 The code has to change. The question ends by itself when the code says the same. Fix the code',
      'The code: 60 days 2 The requirement and the design have to change. The question ends by itself when the words are changed. Change the documents',
      'Somebody else must say 3 Asks a person, and keeps the question in the list until it is answered. Ask a person',
    ])
    expect(html).toContain('Which one is right?')
    expect(html).not.toMatch(/aria-(checked|selected|current|pressed)/)
    expect(textOf(html)).toContain('What the agent thinks: the requirement. 60 days stands in no document.')
    expect(textOf(html)).toContain('Olivia Owner looks after it.')
  })

  test('two requirements that say different things: which text, and no word of the code', () => {
    const html = view(difference({ places: [requirement(), requirement({ position: 2, value: '30 days', says: 'It is emptied after 30 days.', anchor: '4.1', document: { ...design().document!, kind: 'requirements', specTitle: 'Gift list' } })], opinion: { side: 'unsure', reason: null }, pullRequest: null }))
    expect(html).toContain('Which text is right?')
    expect(answers(html).slice(0, 2)).toEqual([
      'The requirement Saved basket, 2.2: 90 days 1 The requirement Gift list, 4.1 has to change. The question ends by itself when the words are changed. Change the requirement',
      'The requirement Gift list, 4.1: 30 days 2 The requirement Saved basket, 2.2 has to change. The question ends by itself when the words are changed. Change the requirement',
    ])
    expect(textOf(html)).not.toMatch(/\bcode\b/i)
    expect(textOf(html)).toContain('What the agent thinks: it cannot tell.')
  })

  test('the design is the odd one, and the requirement is: what has to change is said by name', () => {
    const odd = answers(view(difference({ places: [requirement(), design({ value: '30 days' }), code({ value: '90 days' })] })))
    expect(odd[0]).toContain('The design has to change.')
    expect(odd[0]).toEndWith('Change the design')
    expect(odd[1]).toContain('The requirement and the code have to change.')
    expect(odd[1]).toEndWith('Change the others')
  })

  test('an answer that this person may not give is off, with the words why', () => {
    const html = view(difference({ may: { ...NOTHING, textWrong: true, ask: true } }))
    expect(answers(html)[0]).toEndWith('Fix the code You cannot give this answer, because it makes work for others. Editors, Admins and Owners of the project can.')
    expect(html.match(/<button[^>]*data-difference-press="code_wrong"[^>]*>/)![0]).toContain('disabled')
    expect(html.match(/<button[^>]*data-difference-press="text_wrong"[^>]*>/)![0]).not.toContain('disabled=""')
    expect(html).not.toContain('data-difference-way="not"')
  })

  test('who only reads sees the sides, and nothing to press', () => {
    const html = view(difference({ may: NOTHING, waitsForMe: false }))
    expect(cards(html)).toHaveLength(3)
    expect(html).not.toContain('data-difference-press')
    expect(html).not.toContain('data-difference-way')
    expect(textOf(html)).toContain('You can read this question, but not answer it. Editors, Admins and Owners of the project can answer it. Olivia Owner looks after it.')
  })

  test('one side is left: it says so, and the question can still be handed on or ended', () => {
    const html = view(difference({ places: [requirement(), code({ gone: true })] }))
    expect(textOf(html)).toContain('Only one side is still there, so there is nothing to choose between.')
    expect(answers(html)).toHaveLength(1)
    expect(html).toContain('data-difference-way="not"')
    expect(html).not.toContain('data-difference-keys')
  })

  test('the person who was asked reads who asks, with the words', () => {
    const asked = difference({ state: 'asked', asked: { person: OLIVIA, by: EDDIE, at: AT, words: 'You settled it in the kick-off.' } })
    expect(textOf(view(asked))).toContain('Eddie Editor asked Olivia Owner to say which one is right (')
    expect(textOf(view(asked))).toContain('You settled it in the kick-off.')
    // the page of nobody in particular has no session: "you" is said in the browser test
    expect(textOf(view({ ...asked, asked: { ...asked.asked!, words: null, person: { userId: null, name: null } } }))).toContain('Eddie Editor asked Unnamed member')
  })
})

describe('after an answer', () => {
  const decision = (right: number | null, reason: string | null = null) => ({ by: OLIVIA, at: AT, reason, right })
  const place = { orgSlug: 'acme', projectKey: 'SHOP' }
  const said = (d: Difference, me: string | null = OLIVIA.userId) => {
    const { title, lines } = resultWords(d, me, place, t)
    return [title, ...lines.map((line) => textOf(render(<>{line}</>)))]
  }

  test('it says which side is right, what has to change and who decided', () => {
    const d = difference({ state: 'code_wrong', waits: false, decision: decision(1), may: { ...NOTHING, reopen: true } })
    expect(said(d)).toEqual(['The requirement is right', expect.stringMatching(/^You decided this on .+\.$/), 'The code has to change. The question ends by itself when the code says the same.'])
    expect(said(d, VICTOR.userId)[1]).toStartWith('Olivia Owner decided this on ')
    expect(said({ ...d, state: 'text_wrong', decision: decision(3) })).toEqual(['The code is right', expect.any(String), 'The requirement and the design have to change. The question ends by itself when the words are changed.'])
    // an answer of before the sides had a name
    expect(said({ ...d, decision: decision(null) })[0]).toBe('The requirement is right')
    expect(said({ ...d, places: [], decision: decision(null) })[0]).toBe('The code has to change')
    const html = view(d)
    expect(answers(html)).toEqual([])
    expect(html).not.toContain('data-difference-opinion')
  })

  test('no difference, with the words of the person', () => {
    expect(said(difference({ state: 'not_a_difference', waits: false, decision: decision(null, 'The test shop keeps them for 60 days.') }))).toEqual(['It is not a difference', expect.any(String), 'The test shop keeps them for 60 days.'])
  })

  test('the work item that came of it', () => {
    expect(said(difference({ state: 'code_wrong', waits: false, decision: decision(1), item: { id: PROJECT_ID, key: 'SHOP-41', title: 'Keep a basket for 90 days', status: 'todo' } as never })).at(-1)).toBe('The work for it: SHOP-41 Keep a basket for 90 days')
  })

  const ended = (o: Partial<NonNullable<Difference['ended']>>) => difference({ state: 'gone', waits: false, ended: { why: 'agree', at: AT, commit: null, commitUrl: null, document: null, revision: null, sameAs: null, ...o } })
  test('it ended by itself: the change, the document, the other difference, or the pull request that was closed', () => {
    expect(said(ended({ commit: '1a2b3c4d5e6f', commitUrl: 'https://github.test/c/1a2b3c4' }))).toEqual(['Both sides say the same now', expect.stringMatching(/^On .+, with the change 1a2b3c4 \(opens in a new tab\)$/)])
    expect(said(ended({ document: requirement().document }))[1]).toEndWith('with the new words of Saved basket')
    expect(said(ended({ why: 'same', sameAs: 9 }))).toEqual(['It is the same as another difference', 'Open difference 9'])
    expect(said(ended({ why: 'not_merged' }))[0]).toBe('Pull request 214 was closed without a merge')
    expect(said(ended({}))).toHaveLength(2)
  })

  test('Next leads to the next one that waits; after the last one it leads home', () => {
    const d = difference({ state: 'not_a_difference', waits: false, decision: decision(null, 'x') })
    expect(view(d, { next: { href: '/o/acme/specs/SHOP/differences/15', onPress() {} } })).toMatch(/<a[^>]*href="\/o\/acme\/specs\/SHOP\/differences\/15"/)
    expect(textOf(view(d, { next: null }))).toContain("To the project's home")
    expect(textOf(view(d))).not.toContain('Next')
  })
})

describe('the sentences above', () => {
  test('since when, and between what', () => {
    expect(sinceWords(difference(), t)).toMatch(/^The code and the requirement say different things since pull request 214 was merged (on|at) .+\.$/)
    expect(sinceWords(difference({ pullRequest: null }), t)).toMatch(/^The code and the requirement say different things\. This was found .+\.$/)
    expect(sinceWords(difference({ beforeMerge: true, pullRequest: { ...difference().pullRequest!, mergedAt: null } }), t)).toBe('The code and the requirement say different things in pull request 214, which is not merged yet. Nobody has to answer before that.')
    expect(sinceWords(difference({ state: 'gone' }), t)).toContain('said different things after pull request 214 was merged')
    expect(sinceWords(difference({ places: [requirement(), code({ gone: true })] }), t)).toStartWith('Only one side is still there.')
    expect(sinceWords(difference({ places: [requirement(), design({ value: '30 days' }), code()] }), t)).toStartWith('The requirement, the design, and the code say different things')
  })

  test('whom it waits for', () => {
    const of = (o: Partial<Difference>) => standingWords(difference(o), t)
    expect([
      of({}),
      of({ waitsForMe: false }),
      of({ waitsForMe: false, responsible: null }),
      of({ waitsForMe: false, state: 'asked', asked: { person: VICTOR, by: OLIVIA, at: AT, words: null } }),
      of({ waits: false, waitsForMe: false }),
      of({ waits: false, waitsForMe: false, beforeMerge: true }),
      of({ waits: false, waitsForMe: false, state: 'text_wrong' }),
      of({ waits: false, waitsForMe: false, state: 'gone' }),
    ]).toEqual(['Waits for you', 'Waits for Olivia Owner', 'Waits, and nobody looks after it', 'Waits for Victor Viewer', 'Nothing to answer now', 'Found before the merge', 'Answered', 'Ended'])
  })
})

test('"Ask about it" tells the agent what each side says and where, and leaves the answer to the person', () => {
  const d = difference({ places: [requirement(), design({ says: null, value: null }), code()] })
  expect(questionAbout(d, t)).toBe(
    [
      'Look at difference 12, "How long is a basket kept?" These places say different things:',
      '- Requirement (Saved basket, 2.2): "90 days"',
      '- Design (Checkout service, Clearing job): it says nothing about it',
      '- Code (jobs/clear-baskets.ts:14): "60 days"',
      'What speaks for each side? Read the places and what stands around them. I decide which one is right.',
    ].join('\n'),
  )
  expect(questionAbout(difference({ places: [requirement({ gone: true }), code({ readable: false, says: null, value: null, code: null })] }), t)).toContain('- Code: I cannot open it')
})

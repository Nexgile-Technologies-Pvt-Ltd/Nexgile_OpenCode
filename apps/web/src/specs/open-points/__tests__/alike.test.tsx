/**
 * Other points about the same sentence, without a browser: what the page of a point says of them, in which dialog the answer of another one
 * is given here and what it starts with, and what a dialog offers with which words. The clicks are checked in a browser
 * (`e2e/specs/specs-open-points-alike.e2e.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { OpenPoint, OpenPointAlike, OPEN_POINT_LIMITS, type OpenPointSide, type SentenceAnswer } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { AlikeSection, answeredWith, sameAnswer, useAnswered, type AlikeOfPoint } from '../AlikePoints'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const T0 = '2026-12-20T10:00:00.000Z'
const AT = { orgId: id(9), orgSlug: 'acme-dev', projectKey: 'NEX' }
const none = { fileId: null, fileVersion: null, fileCurrentVersion: null, fileState: null, passageRemovedAt: null, refId: null, url: null, document: null, comment: null, headingPath: null, datedOn: null, date: null } as const
const sentence = { ...none, id: id(20), kind: 'knowledge', readable: true, says: 'A loan ends after three weeks.', name: 'Handbook.md', fileId: id(21), fileVersion: 1, fileCurrentVersion: 1, fileState: 'here' } as unknown as OpenPointSide
const inDocument = { ...none, id: id(22), kind: 'document', readable: true, says: 'A loan ends after two weeks.', name: 'Requirements' } as unknown as OpenPointSide
const ticket = { ...none, id: id(23), kind: 'ticket', readable: true, says: 'Ten days.', name: 'LIB-4' } as unknown as OpenPointSide
const point = (over: Partial<OpenPoint> = {}): OpenPoint =>
  ({ id: id(30), number: 12, key: 'OP-12', kind: 'contradiction', state: 'open', title: 'Two or three weeks?', updatedAt: T0, sides: [sentence, inDocument], rule: null, decision: null, ...over }) as OpenPoint
const RULE = 'A loan ends after two weeks.'
const behaviour = (over: Partial<OpenPoint> = {}) => point({ kind: 'behaviour', sides: [sentence], rule: { id: id(40), ref: 'REQ-1', text: RULE, now: RULE } as OpenPoint['rule'], ...over })
const other = (over: Partial<OpenPointAlike> = {}): OpenPointAlike =>
  OpenPointAlike.parse({ number: 13, key: 'OP-13', kind: 'behaviour', state: 'open', title: 'Another rule', updatedAt: T0, sideId: id(20), rule: { ref: 'REQ-2', text: 'A reminder goes out.' }, today: null, decision: null, ...over })
const contradiction = (over: Partial<OpenPointAlike> = {}) => other({ number: 14, key: 'OP-14', kind: 'contradiction', title: 'Another design', rule: null, today: 'The design says 14 days.', ...over })
const decided = (says: SentenceAnswer, over: Partial<OpenPointAlike> = {}) =>
  other({ state: 'decided', decision: { says, text: says === 'stays' ? RULE : 'It ends after ten days.', reason: 'The new terms.', byName: 'Eddie Editor', at: T0 }, ...over })

describe('the page of a point', () => {
  const show = (alike: OpenPointAlike[], onSame: ((o: OpenPointAlike) => (() => void) | null) | null = () => () => {}) => render(<AlikeSection at={AT} alike={alike} busy={false} onSame={onSame} />)

  test('has nothing of it without another one', () => expect(show([])).toBe(''))

  test('names each with the rule or the words of the design, its state, and what was said of the sentence, why, by whom', () => {
    const text = textOf(show([other(), contradiction(), decided('stays', { number: 15, key: 'OP-15' }), decided('right', { number: 16, key: 'OP-16' }), decided('other', { number: 17, key: 'OP-17' }), other({ number: 18, key: 'OP-18', state: 'dismissed' })].slice(0, 5)))
    for (const words of ['OP-13 Another rule', 'REQ-2 A reminder goes out.', 'The design says 14 days.', 'The sentence is out of date. Why: The new terms.', 'The sentence is right.', 'What is right: It ends after ten days.', 'Something else holds.', 'Eddie Editor']) expect(text).toContain(words)
    // what stays is the rule itself: it is not said twice
    expect(text).not.toContain(`What is right: ${RULE}`)
    expect(show([other()])).toContain('href="/o/acme-dev/specs/NEX/open-points/OP-13"')
  })

  test('five at first, then all of them; the answer of another one only where the reader may give it', () => {
    const many = Array.from({ length: 7 }, (_, i) => decided('stays', { number: 20 + i, key: `OP-${20 + i}` }))
    const markup = show(many)
    expect(markup.match(/data-point-alike-of=/g)).toHaveLength(5)
    expect(textOf(markup)).toContain('Show all 7 points')
    expect(markup).toContain('data-point-same="OP-20"')
    expect(show(many, null)).not.toContain('data-point-same=')
    expect(show(many, () => null)).not.toContain('data-point-same=')
  })

  test('says that one decision can be for several only while there is something to decide', () => {
    const can = 'you can give them the same answer'
    expect([show([other()]), show([other()], null), show([decided('stays')])].map((m) => textOf(m).includes(can))).toEqual([true, false, false])
  })
})

describe('the answer of another point, given here', () => {
  const same = (p: OpenPoint, o: OpenPointAlike, isOldDifference = false) => sameAnswer(p, o, { isOldDifference, reason: 'As in OP-13: The new terms.' })
  const start = (choice: string | null, text: string) => ({ choice, text, reason: 'As in OP-13: The new terms.' })

  test('of a rule: it stays, or it is to be fixed with the words that hold; a third answer to two sources says nothing of a rule', () => {
    expect(same(behaviour(), decided('stays'))).toEqual({ dialog: 'keep', start: start(null, RULE) })
    expect(same(behaviour(), decided('right'))).toEqual({ dialog: 'fix', start: start(null, 'It ends after ten days.') })
    expect(same(behaviour(), decided('other'))).toBeNull()
    // the rule left the text: there is nothing to decide about it
    expect(same(behaviour({ rule: { id: id(40), ref: null, text: RULE, now: null } as OpenPoint['rule'] }), decided('stays'))).toBeNull()
  })

  test('of a contradiction: its document, the sentence, or what somebody wrote', () => {
    expect(same(point(), decided('stays'))).toEqual({ dialog: 'decide', start: start(id(22), 'A loan ends after two weeks.') })
    expect(same(point(), decided('right'))).toEqual({ dialog: 'decide', start: start(id(20), 'It ends after ten days.') })
    expect(same(point(), decided('other'))).toEqual({ dialog: 'decide', start: start('other', 'It ends after ten days.') })
    // out of date, but beside two others, or beside a ticket: somebody has to say which holds
    expect(same(point({ sides: [sentence, inDocument, ticket] }), decided('stays'))).toEqual({ dialog: 'decide', start: start(null, '') })
    expect(same(point({ sides: [sentence, ticket] }), decided('stays'))).toEqual({ dialog: 'decide', start: start(null, '') })
  })

  test('of a difference to an old handbook: in the words of its list', () => {
    expect(same(behaviour(), decided('stays'), true)?.dialog).toBe('code')
    expect(same(point(), decided('right'), true)?.dialog).toBe('handbook')
    expect(same(point(), decided('other'), true)?.dialog).toBe('decide')
  })

  test('none of one that waits or was dismissed; a long reason is cut to what a reason may have', () => {
    expect([same(point(), other()), same(point(), other({ state: 'dismissed' }))]).toEqual([null, null])
    const long = sameAnswer(point(), decided('stays'), { isOldDifference: false, reason: 'ä'.repeat(OPEN_POINT_LIMITS.reasonChars + 5) })!
    expect(Array.from(long.start.reason)).toHaveLength(OPEN_POINT_LIMITS.reasonChars)
  })
})

describe('in a dialog', () => {
  const alike = (points: OpenPointAlike[], over: Partial<AlikeOfPoint> = {}): AlikeOfPoint => ({ points, rulesOn: true, bugsOn: true, ...over })
  const numbers = (a: AlikeOfPoint | undefined, says: SentenceAnswer | 'dismissed' | null) => answeredWith(a, () => says).map((x) => x.point.number)

  test('those that wait and that the answer answers: a third answer is not for rules, and no rule while rules cannot be decided, or when it is gone', () => {
    const all = [other(), contradiction(), decided('stays', { number: 15 }), other({ number: 16, state: 'dismissed' }), other({ number: 17, rule: null }), other({ number: 18, state: 'proposed' })]
    expect([numbers(alike(all), 'stays'), numbers(alike(all), 'right'), numbers(alike(all), 'other'), numbers(alike(all), 'dismissed'), numbers(alike(all), null), numbers(undefined, 'stays')]).toEqual([[13, 14, 18], [13, 14, 18], [14], [13, 14, 17, 18], [], []])
    expect(numbers(alike(all, { rulesOn: false }), 'stays')).toEqual([14])
  })

  function Fields({ a, says, right }: { a: AlikeOfPoint; says: SentenceAnswer | 'dismissed'; right?: string }) {
    const { also, fields, submit } = useAnswered(a, () => says, false, right)
    return <div data-also={JSON.stringify(also)} title={submit('Decide')}>{fields}</div>
  }
  const then = (a: AlikeOfPoint, says: SentenceAnswer | 'dismissed', right?: string) => [...render(<Fields a={a} says={says} right={right} />).matchAll(/data-point-also-then="[a-zA-Z]+">([^<]*)</g)].map((m) => m[1])

  test('each says what becomes of it, and goes along with the version and the words of its rule as they are read', () => {
    const both = alike([other(), contradiction()])
    expect(then(both, 'stays')).toEqual(['This rule stays as it is.', 'What holds: The design says 14 days.'])
    expect(then(both, 'right', 'It ends after ten days.')).toEqual(['This rule is to be fixed too, in the same bug.', 'It gets the same decision.'])
    expect(then({ ...both, bugsOn: false }, 'right', 'It ends after ten days.')).toEqual(['This rule is to be fixed too.', 'It gets the same decision.'])
    expect(then(both, 'right', 'A reminder  goes out.')).toEqual(['This rule says that already, so it stays.', 'It gets the same decision.'])
    expect(then(alike([contradiction({ today: null })]), 'stays')).toEqual(['It gets the same decision.'])
    expect(then(both, 'other')).toEqual(['It gets the same decision.'])
    expect(then(both, 'dismissed')).toEqual(['It is dismissed too.', 'It is dismissed too.'])
    const markup = render(<Fields a={both} says="stays" />)
    expect(textOf(markup)).toContain(en('specs.openPoints.alike.chosen', { count: 2 }))
    // the button says it too: the list can be out of sight
    expect(markup).toContain('title="Decide for 3 points"')
    expect(JSON.parse(/data-also="([^"]*)"/.exec(markup)![1]!.replaceAll('&quot;', '"'))).toEqual({ also: [{ number: 13, updatedAt: T0, rule: 'A reminder goes out.' }, { number: 14, updatedAt: T0 }] })
  })

  test('nothing is there, and nothing goes along, where the answer is for no other', () => {
    expect(render(<Fields a={alike([])} says="stays" />)).toBe('<div data-also="{}" title="Decide"></div>')
    expect(render(<Fields a={alike([other()])} says="other" />)).toBe('<div data-also="{}" title="Decide"></div>')
  })
})

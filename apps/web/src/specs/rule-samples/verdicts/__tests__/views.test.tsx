/** EAS-6: what the table of verdicts shows. Presses, files and the whole way are in `specs-verdict-files.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import type { VerdictFileRow } from '@nexgile/platform-client'
import { render, textOf } from '../../../__tests__/fixtures'
import { graded, rule, SAMPLE, uid } from '../../__tests__/world'
import { VerdictsTable, type VerdictsTableProps } from '../VerdictsTable'
import { row } from './world'

const RAW_KEY = /specs\.[a-z]+[A-Z]?[\w.]*\.[\w.]+/
const table = (rows: VerdictFileRow[], over: Partial<VerdictsTableProps> = {}) => render(<VerdictsTable rows={rows} state="read" caption="All rows" orgSlug="acme" projectKey="NEX" busy={false} onDecide={() => {}} {...over} />)
const cells = (html: string) => [...html.matchAll(/<(?:td|th scope="row")[^>]*>(.*?)<\/(?:td|th)>/gs)].map((m) => textOf(m[1]!))

describe('the table of verdicts', () => {
  test('the columns of the page, and a rule that is confirmed', () => {
    const html = table([row()])
    expect(textOf(html.match(/<thead>.*<\/thead>/s)![0])).toBe('Rule In our words Verdict Remark of the expert By What happens Leave this row out')
    expect(cells(html).slice(0, 6)).toEqual(['POL-117', 'A policy that was unpaid for 61 days ends.', 'Right', '', 'Kim', 'confirmed'])
    expect(html).toContain('aria-label="Leave out the verdict on POL-117"')
    expect(html).not.toMatch(RAW_KEY)
  })
  test('two people who disagree: both verdicts, both names, and what the other one says is right', () => {
    const html = table([row({ does: 'question', remark: '20 percent since March', others: [{ name: 'Jonas', answer: 'wrong', right: 'After 90 days.' }] })])
    expect(cells(html).slice(2, 6)).toEqual(['Right / Wrong', '20 percent since March Jonas: Wrong, right is: After 90 days.', 'Kim , Jonas', 'an open question for both'])
  })
  test('what is right, how sure, and what the same person said before', () => {
    const html = table([row({ answer: 'nearly', right: 'After 60 days.', sure: 'unsure', state: 'changes', does: 'suggest', before: { answer: 'right', right: null } })])
    expect(cells(html).slice(2, 4)).toEqual(['Partly right not sure Kim said before: Right', 'Right is: After 60 days.'])
    expect(textOf(table([row({ sure: 'sure' })]))).not.toContain('sure')
  })
  test('a rule that has other words by now, or is gone', () => {
    expect(textOf(table([row({ now: 'words', nowText: 'It ends after 90 days.', does: 'counts' })]))).toContain('The rule says now: It ends after 90 days.')
    expect(textOf(table([row({ now: 'gone', does: 'counts' })]))).toContain('The rule is no longer in the document.')
  })
  test('a word that is not on the list: where it stands, and what it can mean', () => {
    const html = table([row({ said: 'hmm', answer: null, state: 'problem', problem: 'unknown_word', does: null })])
    expect(textOf(html)).toContain('Sheet “Rules”, row 14: “hmm” is not on the list of verdicts.')
    expect([...html.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1])).toEqual(['Choose…', 'Right', 'Partly right', 'Wrong', 'The handbook is right', 'I do not know', 'Leave this row out'])
    expect(html).toContain('aria-label="What does it mean? Sheet “Rules”, row 14"')
    expect(cells(html)[5]).toBe('waits for you')
  })
  test('of two verdicts of one person the one that holds is chosen, and not guessed', () => {
    const html = table([row({ state: 'problem', problem: 'two_verdicts', does: null })])
    expect(textOf(html)).toContain('Kim gives this rule more than one verdict in the file. This one holds')
    expect(html).not.toContain('<select')
  })
  test('what somebody said it means can be undone, until the file is taken over', () => {
    const decided = row({ said: 'hmm', problem: 'unknown_word', decided: true })
    expect(textOf(table([decided]))).toContain('Sheet “Rules”, row 14: You said that this means “Right”. Undo')
    const taken = table([{ ...decided, state: 'taken', effect: 'confirmed' }], { state: 'taken' })
    expect(textOf(taken)).toContain('You said that this means “Right”.')
    expect(taken).not.toContain('<button')
  })
  test('a row that is left out can be taken after all; one that says nothing has only the way back', () => {
    expect(textOf(table([row({ state: 'left_out', does: null })]))).toContain('left out Take it after all')
    const nothing = table([row({ state: 'left_out', answer: null, said: 'hmm', problem: 'unknown_word', does: null })])
    expect(textOf(nothing)).toContain('is not on the list of verdicts. Undo')
    expect(nothing).not.toContain('Take it after all')
  })
  test('a row of no rule of this sample can only be left out', () => {
    const html = table([row({ rule: null, state: 'problem', problem: 'no_rule', does: null })])
    expect(cells(html)[0]).toBe('No rule of this sample')
    expect(html).not.toMatch(/<select|<button/)
  })
  test('an empty row says so, without a name and without anything that happens', () => {
    expect(cells(table([row({ said: '', answer: null, state: 'empty', does: null })])).slice(2, 6)).toEqual(['No verdict yet', '', '', ''])
  })
  test('nobody is named: the row says so', () => {
    expect(cells(table([row({ expert: null })]))[4]).toBe('Nobody is named')
  })
  test('what an expert wrote is text, whatever it looks like', () => {
    const html = table([row({ expert: '<b>Kim</b>', remark: '=HYPERLINK("https://bad.example.test")', answer: 'wrong', right: '<img src=x onerror=alert(1)>' })])
    expect(html).not.toMatch(/<img|<b>Kim|<a [^>]*bad\.example/)
    expect(textOf(html)).toContain('=HYPERLINK(')
  })
  test('#2544: in a project that can only be read a file that waited says what stands in it, and asks nothing', () => {
    const rows = [row(), row({ said: 'hmm', answer: null, state: 'problem', problem: 'unknown_word', does: null }), row({ state: 'left_out' })]
    const html = table(rows, { onDecide: null })
    expect(html).not.toMatch(/<select|<button/)
    for (const words of ['A policy that was unpaid for 61 days ends.', 'Kim', '“hmm” is not on the list of verdicts.']) expect(textOf(html)).toContain(words)
    expect(textOf(html)).not.toContain('waits for you')
  })
  test('while something is on its way nothing else can be pressed', () => {
    expect([...table([row(), row({ id: uid(901), said: 'hmm', answer: null, state: 'problem', problem: 'unknown_word', does: null })], { busy: true }).matchAll(/<(?:button|select)[^>]*>/g)].every(([tag]) => tag.includes('disabled=""'))).toBe(true)
  })
  test('an open point leads to it', () => {
    expect(table([row({ state: 'taken', effect: 'point', does: 'point', answer: 'handbook', point: 7 })], { state: 'taken' })).toMatch(/<a [^>]*href="\/o\/acme\/specs\/NEX\/[^"]*7"[^>]*>Open OP-7</)
  })
})

test('the sample and the answer that the other tests stand on have what a table adds', () => {
  expect(graded()).toMatchObject({ expert: null, sure: null, remark: null })
  expect([rule().id, SAMPLE]).toEqual([uid(200), uid(100)])
})

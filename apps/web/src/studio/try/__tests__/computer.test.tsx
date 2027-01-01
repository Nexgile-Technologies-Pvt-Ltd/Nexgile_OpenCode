/** The computer on which an agent works (SBX-4), in the side page of its step and in the view of a try. */
import { expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { TryComputer, TryStep } from '@nexgile/agent-spec/studio-link'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { clockOf, ComputerBox, computerLine } from '../Computer'
import { AT, step } from './made-up'

setupI18n()
const { t } = i18n
const PAGE = { site: 'parts.example.test', address: 'https://parts.example.test/prices?page=2', title: 'Prices, page 2 of 5', lines: ['P-19 · 12.40 EUR · 3 days', 'P-20 · 320.00 EUR · 14 days'] }
const ACT = { does: 'press', on: 'Next page', why: 'There are more prices on the next page.', end: 'done' }
const computer = (more: Partial<TryComputer> = {}): TryComputer => ({ state: 'works', workedMs: 134_000, since: null, acts: 4, page: PAGE, act: ACT, files: [{ name: 'prices.csv' }], ...more })
const worked = (more: Partial<TryComputer> = {}): TryStep => step({ key: 'fetch', kind: 'computer', state: 'running', computer: computer(more) })
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const box = (one: TryStep, more?: ReactNode) => html(<ComputerBox step={one} title="Fetch prices from the portal">{more}</ComputerBox>)

test('the clock counts the time at work, and goes on only while it works', () => {
  const now = Date.parse(AT)
  expect(clockOf({ workedMs: 134_000, since: null }, now)).toBe('2:14')
  expect(clockOf({ workedMs: 0, since: null }, now)).toBe('0:00')
  expect(clockOf({ workedMs: 134_000, since: new Date(now - 6_000).toISOString() }, now)).toBe('2:20')
  // the clocks of two machines are never quite the same
  expect(clockOf({ workedMs: 134_000, since: new Date(now + 3_000).toISOString() }, now)).toBe('2:14')
  expect(clockOf({ workedMs: 3_725_000, since: null }, now)).toBe('1:02:05')
})

test('it shows the site, the last lines of the page, what is pressed next and why, and the files', () => {
  const markup = box(worked(), <button type="button">Watch</button>)
  expect(words(markup)).toBe('Fetch prices from the portal Works, 2:14 parts.example.test https://parts.example.test/prices?page=2 Prices, page 2 of 5 P-19 · 12.40 EUR · 3 days P-20 · 320.00 EUR · 14 days Next page There are more prices on the next page. Watch Files: prices.csv')
  expect(markup).toContain('data-computer-control="">Next page<')
  // only the step of a computer has one
  expect(box(step({ key: 'a', kind: 'agent' }))).toBe('')
})

test('each state has a word, and a page that is not there says so', () => {
  const said = (['works', 'waits', 'asks', 'taken', 'over'] as const).map((state) => words(box(worked({ state, page: null, act: null, files: [] }))))
  expect(said).toEqual(['Works', 'Waits', 'Asks a person', 'A person works on it', 'Over'].map((state) => `Fetch prices from the portal ${state}, 2:14 There is no page yet.`))
})

test('what is no control of the page has no frame, and nothing of a page is markup', () => {
  for (const act of [null, { ...ACT, does: 'look', on: null }, { ...ACT, does: 'open', on: 'https://parts.example.test' }, { ...ACT, on: null }]) expect(box(worked({ act }))).not.toContain('data-computer-control')
  const markup = box(worked({ page: { ...PAGE, title: '<img src=x>', lines: ['<script>alert(1)</script>'] }, act: { ...ACT, on: '<b>Order</b>' }, files: [{ name: '<i>.csv' }] }))
  expect(markup).not.toMatch(/<(img|script|b|i)\b/)
})

test('the closed card of the step says it in one line', () => {
  expect(computerLine(t, computer())).toBe('Works, 2:14 · 4 acts · Files: prices.csv')
  expect(computerLine(t, computer({ state: 'over', acts: 1, files: [] }))).toBe('Over, 2:14 · 1 act')
})

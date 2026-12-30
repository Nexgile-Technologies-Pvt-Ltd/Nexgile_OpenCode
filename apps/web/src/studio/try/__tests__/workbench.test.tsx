/** The workbench on which an agent works (TOL-4), in the side page of its step and in the view of a try, and the question about a package. */
import { expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { TryAsk, TryStep, TryWorkbench } from '@nexgile/agent-spec/studio-link'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { Ask, askTitle } from '../Asks'
import { WorkbenchBox, workbenchLine } from '../Workbench'
import { AT, step } from './made-up'

setupI18n()
const { t } = i18n
const act = (more: Partial<TryWorkbench['acts'][number]> = {}): TryWorkbench['acts'][number] => ({ does: 'run', on: 'npm test -- price', end: 'done', code: 0, lines: ['14 passing'], ...more })
const bench = (more: Partial<TryWorkbench> = {}): TryWorkbench => ({ state: 'works', workedMs: 134_000, since: null, commands: 38, most: 200, acts: [act()], files: [{ name: 'report.md' }], ...more })
const worked = (more: Partial<TryWorkbench> = {}): TryStep => step({ key: 'repair', kind: 'workbench', state: 'running', workbench: bench(more) })
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const box = (one: TryStep, more?: ReactNode) => html(<WorkbenchBox step={one} title="Repair the price">{more}</WorkbenchBox>)

test('it shows the last commands with what they printed, how many there may be, and the files', () => {
  const markup = box(worked({ acts: [act({ end: 'failed', code: 1, lines: ['1 failing: price.test.ts:18'] }), act({ does: 'write', on: 'src/price.ts', code: null, lines: [] }), act()] }), <button type="button">Watch</button>)
  expect(words(markup)).toBe('Repair the price Works, 2:14 /work $ npm test -- price 1 failing: price.test.ts:18 It ended with code 1. # writes src/price.ts /work $ npm test -- price 14 passing Watch 38 of 200 commands · Files: report.md')
  // only the step of a workbench has one
  expect(box(step({ key: 'a', kind: 'agent' }))).toBe('')
})

test('each state and each end that is not as usual has a word', () => {
  const said = (['works', 'waits', 'asks', 'taken', 'over'] as const).map((state) => words(box(worked({ state, acts: [], files: [] }))))
  expect(said).toEqual(['Works', 'Waits', 'Asks a person', 'A person works on it', 'Over'].map((state) => `Repair the price ${state}, 2:14 Nothing was done yet. 38 of 200 commands`))
  const ends = ['done', 'failed', 'stopped', 'gone', 'refused', 'runs', 'asks'].map((end) => /data-workbench-end="[^"]*">([^<]*)</.exec(box(worked({ acts: [act({ end, code: null })] })))?.[1] ?? null)
  expect(ends).toEqual([null, 'It did not work.', 'It was stopped.', 'The box ended in the middle.', 'It is not allowed.', 'It goes on in the background.', 'A person is asked.'])
})

test('each act has its words, and one that is newer than this app stands there as it is', () => {
  const said = (does: string, on: string | null = 'x') => words(box(worked({ acts: [act({ does, on, code: null, lines: [] })], files: [] }))).slice('Repair the price Works, 2:14 '.length, -' 38 of 200 commands'.length)
  expect(['look_at', 'stop', 'read', 'write', 'change', 'list', 'find', 'hand_out', 'bring_in', 'ask_for_package'].map((does) => said(does))).toEqual([
    '# looks at the command x', '# stops the command x', '# reads x', '# writes x', '# changes x', '# lists x', '# looks for x', '# hands out x', '# brings in x', '# asks for the package x',
  ])
  expect(said('start_in_background', 'npm start')).toBe('/work $ npm start')
  expect([said('dream'), said('dream', null), said('constructor')]).toEqual(['# dream x', '# dream', '# constructor x'])
})

test('nothing that a command prints is markup', () => {
  const markup = box(worked({ acts: [act({ on: 'echo "<b>x</b>"', lines: ['<img src=x onerror=alert(1)>', '<script>alert(1)</script>'] })], files: [{ name: '<i>.csv' }] }))
  expect(markup).not.toMatch(/<(img|script|b|i)\b/)
  expect(markup).toContain('&lt;script&gt;')
})

test('the closed card of the step says it in one line', () => {
  expect(workbenchLine(t, bench())).toBe('Works, 2:14 · 38 of 200 commands · Files: report.md')
  expect(workbenchLine(t, bench({ state: 'over', commands: 1, most: 1, files: [] }))).toBe('Over, 2:14 · 1 of 1 command')
})

const question = (input: object): TryAsk => ({
  id: 'a-1', role: 'platform-team', title: 'Repair the price: allow the package "left-pad" from npm', until: AT, state: 'open',
  about: { kind: 'approval', action: 'workbench:repair', input, amount: null, effect: 'final', askedBy: 'workbench:repair', because: null, given: 0, needed: 1 },
} as unknown as TryAsk)
const MODEL = { actions: {}, reads: {} } as unknown as Parameters<typeof askTitle>[2]

test('the question about a package says which one, from where and why, and the reason of the agent is a quote', () => {
  const ask = question({ value: { from: 'npm', name: 'left-pad', why: 'It fills up <b>numbers</b>.' } })
  expect(askTitle(t, ask, MODEL)).toBe('May it install “left-pad”?')
  const markup = html(<Ask ask={ask} model={MODEL} said={[]} onSay={() => Promise.resolve(1)} />)
  expect(markup).toContain('<blockquote dir="auto" class="border-s-2 border-border ps-3 wrap-anywhere">It fills up &lt;b&gt;numbers&lt;/b&gt;.</blockquote>')
  expect(words(markup)).toContain('“left-pad” from npm, with what it needs itself.')
  expect(words(markup)).toContain('An agent installs only the packages that its package names. For another one, a person says yes.')
  // what is too long to be told whole is no such question for this page, and shows as it came
  const cut = question({ cut: '{"from":"npm"', bytes: 90_000 })
  expect(askTitle(t, cut, MODEL)).toContain('workbench:repair')
})

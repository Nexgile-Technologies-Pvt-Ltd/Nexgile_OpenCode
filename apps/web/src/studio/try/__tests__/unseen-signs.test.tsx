/** What a try tells of a case, of a page outside and of a program, and what two people wrote: a sign that nobody sees stands there written out. */
import { expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { TryCode, TryComputer, TryPlan } from '@nexgile/agent-spec/studio-link'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { allWritten } from '../../all-written'
import { BothChanged } from '../../changes/BothChanged'
import { CodeRuns } from '../CodeRuns'
import { WhatComes } from '../Comes'
import { ComputerBox, computerLine } from '../Computer'
import { Shown } from '../parts'
import { linesOf } from '../Plan'
import { step } from './made-up'

setupI18n()
/** Turns the direction of what follows: "gpj.exe" reads as "exe.jpg". */
const TURNS = '\u202e'
const OUT = '[U+202E]'
const html = (node: ReactNode): string => {
  const markup = renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
  expect(markup).not.toContain(TURNS)
  return markup
}

test('every text of what was told, however deep it stands, and nothing else of it', () => {
  const told = { at: 3, isOver: true, by: null, lines: ['one', `two${TURNS}`], within: [{ name: `gpj.exe${TURNS}` }] }
  expect(allWritten(told)).toEqual({ at: 3, isOver: true, by: null, lines: ['one', `two${OUT}`], within: [{ name: `gpj.exe${OUT}` }] })
  expect(told.lines[1]).toBe(`two${TURNS}`)
})

test('the page on which an agent works, what it presses and why, and its files', () => {
  const computer: TryComputer = {
    state: 'works', workedMs: 1000, since: null, acts: 1, files: [{ name: `a${TURNS}gpj.exe` }], act: { does: 'press', on: `Pay${TURNS}`, why: `It says so${TURNS}`, end: 'done' },
    page: { site: 'parts.example.test', address: `https://parts.example.test/${TURNS}`, title: `Prices${TURNS}`, lines: [`12.40 EUR${TURNS}`] },
  }
  const box = html(<ComputerBox step={step({ key: 'fetch', kind: 'computer', computer })} title="Fetch prices" />)
  for (const words of [`Prices${OUT}`, `12.40 EUR${OUT}`, `Pay${OUT}`, `It says so${OUT}`, `a${OUT}gpj.exe`, `test/${OUT}</p>`]) expect(box).toContain(words)
  expect(computerLine(i18n.t, computer)).toContain(`a${OUT}gpj.exe`)
})

test('a program of an agent, what it printed and its files', () => {
  const said = (text: string): TryCode['output'] => ({ text, bytes: new TextEncoder().encode(text).length })
  const run = { state: 'done', times: null, limits: null, limit: null, line: null, program: said(`if x:${TURNS}`), output: said(`paid${TURNS}`), errors: said(`no${TURNS}`), files: [{ name: `b${TURNS}gpj.exe`, bytes: 3 }] } as unknown as TryCode
  const runs = html(<CodeRuns runs={[run]} />)
  for (const words of [`if x:${OUT}`, `paid${OUT}`, `no${OUT}`, `b${OUT}gpj.exe`]) expect(runs).toContain(words)
  // all of it is there, also when a sign is written longer than it is
  expect(runs).not.toContain('data-cut')
})

test('what would go out, a value as JSON, the plan of an agent, and the two sides of one place', () => {
  const comes = html(
    <WhatComes shows={{ as: null, parts: [{ to: `Kim${TURNS}`, title: `Offer${TURNS}`, text: `Dear Kim${TURNS}`, files: [] }], others: [`Lee${TURNS}`], people: null, records: null, leftOut: [], facts: [{ kind: 'written_down_at', value: `Case 4${TURNS}` }] }} />,
  )
  for (const words of [`Kim${OUT}`, `Offer${OUT}`, `Dear Kim${OUT}`, `Lee${OUT}`, `Case 4${OUT}`]) expect(comes).toContain(words)
  expect(html(<Shown label="Answer" name="output" fields={[]} value={{ cut: `{"to":"Kim${TURNS}`, bytes: 900 }} />)).toContain(`Kim${OUT}`)
  const plan = { jobs: [{ id: 'a', title: `Read${TURNS}`, state: 'works', workers: 1 }], more: 0, changed: 0, isOver: false } as unknown as TryPlan
  expect(linesOf(i18n.t, plan, 'running')[0]!.title).toBe(`Read${OUT}`)
  const both = html(<BothChanged sides={[['ours', 'studio.git.conflict.studio'], ['theirs', 'studio.git.conflict.git']] as never} conflict={{ what: 'value', path: ['title'], ours: 'Refund', theirs: `Refund${TURNS}` } as never} />)
  expect(both).toContain(`>Refund${OUT}<`)
})

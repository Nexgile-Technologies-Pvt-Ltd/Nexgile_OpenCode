/** A step that decides what a letter is about, with cases that people have marked. */
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { ClassifyStep } from '@nexgile/agent-spec/schema'
import type { StudioClassCase, StudioClassMeasurement } from '@nexgile/platform-client'

export const STEP: ClassifyStep = {
  id: 'about', title: 'What is it about?', kind: 'classify', of: '${input.letter}', model: 'small', budget: { money: { amount: '0.02', currency: 'EUR' } },
  classes: [
    { id: 'order', title: 'Order', description: 'The customer wants to buy something.' },
    { id: 'question', title: 'Question', description: 'The customer wants to know something.' },
    { id: 'other', title: 'Something else', description: 'Everything else.' },
  ],
}
const line = (id: string) => JSON.stringify({ ...STEP, id })
const WORKFLOW = `id: mailbox
title: Mailbox
time_zone: Europe/Berlin
case: { key: "\${input.id}" }
triggers: []
deadline: 1h
input: { type: object, properties: { id: { type: string }, letter: { type: string } }, required: [id, letter] }
steps:
  - ${line('about')}
  - id: sure
    title: Is it sure enough?
    kind: choose
    branches:
      - { id: not-sure, title: Look again, when: "\${steps.about.output.score} < 0.8", steps: [${line('tone')}] }
    otherwise: { steps: [] }
  - { id: done, title: Done, kind: end, result: done }
`
const PACKAGE = 'format: nexgile.agents/v1\nname: mailbox\nversion: "1.0.0"\ntitle: Mailbox\ndescription: Letters are sorted.\nowner: role:service-lead\n'
const bytes = (text: string) => new TextEncoder().encode(text)
export const FILES: PackageFiles = new Map([['agent-package.yaml', bytes(PACKAGE)], ['workflows/mailbox.yaml', bytes(WORKFLOW)]])

const idOf = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const caseOf = (n: number, right: string | null, said: string | null, score = '0.90'): StudioClassCase => ({
  id: idOf(n), characters: 8, excerpt: `Letter ${n}`, class: right, markedBy: right === null ? null : { id: idOf(900), name: 'Eddie Editor' }, markedAt: right === null ? null : '2026-12-28T10:00:00.000Z',
  said: said === null ? null : { class: said, score },
})
export const measurementOf = (more: Partial<StudioClassMeasurement> = {}): StudioClassMeasurement => ({
  id: idOf(800), of: `sha256:${'1'.repeat(64)}`, runtime: 'Test machine', area: 'try-out', model: 'quick-1', startedBy: { id: idOf(900), name: 'Eddie Editor' }, startedAt: '2026-12-28T10:00:00.000Z',
  state: 'done', endedAt: '2026-12-28T10:01:00.000Z', message: null, cases: 3, none: 0, costUsd: '0.0012', ...more,
})

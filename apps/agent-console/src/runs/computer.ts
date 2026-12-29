/** What the events of a run say about the computers of its agents (SBX-4): the acts, one after the other, and the files. */
import type { ComputerDoes, RunEvent } from '@nexgile/agent-runtime/contracts'
import type { TextKey } from '../i18n/index.ts'
import { someAct } from './act-words.ts'
import type { RunEventView, ValueState } from './types.ts'
import { shortened, type Words } from './words.ts'

type EventOf<T extends RunEvent['type']> = Extract<RunEvent, { type: T }>
export type ActOfComputer = EventOf<'computer.acted'>
export interface ShownAct {
  /** Of the event. */
  number: number
  at: string
  /** The person who did it with their own hands. Null: the agent. */
  person: string | null
  act: ActOfComputer
  /** Whether this person may read what it was about. */
  values: ValueState
}

/** The acts on the computer of a step, the newest first. */
export const actsOf = (events: readonly RunEventView[], step: string): ShownAct[] =>
  events.flatMap(({ event, number, at, actor, values }) => (event.type === 'computer.acted' && event.step === step ? [{ number, at, person: actor.kind === 'person' ? actor.id : null, act: event, values }] : [])).reverse()

/** The files that the sites gave and that the agent wrote in this step, each once, as they were called last. */
export function filesOf(events: readonly RunEventView[], step: string): Array<{ id: string; name: string }> {
  const found = new Map<string, string>()
  const isOf = (key: string): boolean => key === step || key.startsWith(`${step}/`)
  for (const { event } of events) if ((event.type === 'file.came' && event.field.startsWith(`computer:${step}`)) || ((event.type === 'file.written' || event.type === 'file.made') && isOf(event.step))) found.set(event.file, event.name)
  return [...found].map(([id, name]) => ({ id, name }))
}

/** `2:14`, as a clock counts, and `1:02:14` from an hour on. */
export function clockOf(ms: number): string {
  const seconds = Math.floor(ms / 1000)
  const [hours, minutes, rest] = [Math.floor(seconds / 3600), Math.floor((seconds % 3600) / 60), seconds % 60]
  const two = (value: number): string => String(value).padStart(2, '0')
  return hours > 0 ? `${hours}:${two(minutes)}:${two(rest)}` : `${minutes}:${two(rest)}`
}

/** `Press “Next page”`: the texts of the page that shows the computer. */
const ON: Readonly<Partial<Record<ComputerDoes, TextKey>>> = {
  open: 'computers.act.open', press: 'computers.act.press', point: 'computers.act.press', enter: 'computers.act.enter', fill: 'computers.act.fill', choose: 'computers.act.choose', attach: 'computers.act.attach', tab: 'computers.act.tab', sign_in: 'computers.act.signIn', key: 'computers.act.key',
}

export function actWords(act: ComputerDoes, on: string | null, value: string | null, words: Words): string {
  const about = act === 'key' ? value : on
  const known = ON[act]
  return known === undefined || about === null || about === '' ? someAct(act, words) : words.t(known, { on: words.quoted(shortened(about)) })
}

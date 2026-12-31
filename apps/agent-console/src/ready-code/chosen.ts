/** What somebody has chosen on the page "Use it from a program" (TLK-3), as it stands in its address. */
import { CODE_LANGUAGES, CODE_WAYS, type CodeFacts, type CodeLanguage, type CodeWay } from '@nexgile/agent-spec/program-code'
import type { Facts } from './place.ts'

/** What the example needs of the answer. The start from which somebody came is the one that it names. */
export function factsIn(area: string, found: Facts, trigger: string | null = null): CodeFacts {
  const { starts, input, output, question } = found
  const api = trigger !== null && starts.api.includes(trigger) ? [trigger, ...starts.api.filter((one) => one !== trigger)] : starts.api
  return { ...found, area, starts: { ...starts, api }, input: input as CodeFacts['input'], output: output as CodeFacts['output'], question: question as CodeFacts['question'] }
}

export const SHELLS = ['sh', 'powershell'] as const
export type Shell = (typeof SHELLS)[number]
export interface Chosen {
  way: CodeWay
  language: CodeLanguage
  shell: Shell
  /** The workflow that was chosen for an agent with which nobody talks. */
  workflow: string | null
}
/** What stands in the address. `isWindows`: what the browser says about the computer. */
export function chosenIn(query: URLSearchParams, isWindows: boolean): Chosen {
  const oneOf = <T extends string>(all: readonly T[], name: string): T | undefined => all.find((one) => one === query.get(name))
  return { way: oneOf(CODE_WAYS, 'way') ?? CODE_WAYS[0], language: oneOf(CODE_LANGUAGES, 'in') ?? CODE_LANGUAGES[0], shell: oneOf(SHELLS, 'shell') ?? (isWindows ? 'powershell' : 'sh'), workflow: query.get('workflow') }
}
export const queryOf = ({ way, language, shell, workflow }: Chosen): string => `?${new URLSearchParams({ way, in: language, shell, ...(workflow !== null && { workflow }) }).toString()}`

/** The line that puts the key where the example looks for it. */
export const setLine = (shell: Shell, variable: string): string => (shell === 'sh' ? `export ${variable}='…'` : `$env:${variable} = '…'`)

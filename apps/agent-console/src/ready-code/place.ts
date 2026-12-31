/**
 * Where the page "Use it from a program" is (TLK-3): below the agent, the start or the conversation from which somebody came, so that the way back leads there.
 * The pages with a link to it load this file, so nothing of the examples may come with it.
 */
import type { Answer } from '../api/client.ts'
import { type AreaOfMe, isHere, maySee } from '../pages/index.ts'
import { areaPath } from '../state/address.ts'

export type Facts = Answer<'ready_code.get'>
export interface CodeOf {
  kind: Facts['kind']
  package: string
  name: string
}
/** The last part of each address. */
export const CODE = 'code'

export const mayUseCode = (area: AreaOfMe): boolean => isHere({ feature: 'programs' }, area) && maySee({ needs: 'ready_code.get' }, area.roles)

export const codeOfAgent = (area: string, one: { package: string; id: string }): string => areaPath(area, 'agents', one.package, one.id, CODE)
/** `start`: one of its starts, with the name of the package and the workflow in front, or both of these alone. */
export const codeOfStart = (area: string, start: string): string => areaPath(area, 'starts', start, CODE)
export const codeOfTalk = (area: string, conversation: string): string => areaPath(area, 'conversations', conversation, CODE)

/** `refund.take-back.by-program`, and `refund.take-back` where nobody has chosen a start. */
export function startIn(id: string): { package: string; workflow: string; trigger: string | null } | null {
  const [name, workflow, trigger = null, ...more] = id.split('.')
  return !name || !workflow || trigger === '' || more.length > 0 ? null : { package: name, workflow, trigger }
}

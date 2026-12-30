/** The form for a Git server (TOL-5, docs/agents/repositories.md): what an agent may never push, and when another administrator has to agree. */
import { type Draft, linesOf } from '../http-services/form.ts'
import { HAS_ITS_OWN_ADDRESS } from '../http-services/words.ts'
import { hiddenOf } from './web-form.ts'

/** What holds when the settings say nothing about it, as the Runtime has it. */
export const USUALLY_NOT_IN_CODE: readonly string[] = ['card', 'iban', 'us_ssn', 'secret']
export const USUAL_BRANCHES = 'agent/'

export const lacksAddress = ({ values }: Draft): boolean => HAS_ITS_OWN_ADDRESS.includes(values.server ?? '') && (values.url ?? '').trim() === ''

/** Whether `wide` allows this one: the same name, or `acme/*` for everything of an owner. Small and capital letters are the same. */
const isWithin = (one: string, wide: string): boolean => {
  const [small, other] = [one.toLowerCase(), wide.toLowerCase()]
  return other === '*' || small === other || (other.endsWith('/*') && small !== '*' && small.startsWith(other.slice(0, -1)))
}

/** Agents can change more, or more can stand in a push. The Runtime decides it by the same rules (`gitAllowsMore`), and this only says so beforehand. */
export function gitAllowsMore(before: Draft, now: Draft): boolean {
  const lines = ({ values }: Draft, field: string): string[] => linesOf(values[field])
  const beginOf = ({ values }: Draft): string => (values.branches ?? '').trim() || USUAL_BRANCHES
  const [then, today] = [lines(before, 'never'), lines(now, 'never')]
  return (
    lines(now, 'repositories').some((one) => !lines(before, 'repositories').some((wide) => isWithin(one, wide))) ||
    !beginOf(now).startsWith(beginOf(before)) ||
    // without a line, the files that a server runs by itself are the ones, and a list of one's own takes their place
    (then.length === 0 ? today.length > 0 : then.some((one) => !today.includes(one))) ||
    hiddenOf(before, USUALLY_NOT_IN_CODE).some((one) => !hiddenOf(now, USUALLY_NOT_IN_CODE).includes(one))
  )
}

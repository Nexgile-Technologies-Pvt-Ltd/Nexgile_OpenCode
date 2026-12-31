import { NotNow } from '../contracts/index.ts'
import { JUDGED_CHECK } from './judged/name.ts'

const whoLooks = (name: string): string => (name === JUDGED_CHECK ? 'the model that judges its rules in words' : `"${name}"`)

/** "The company wants "Export control" to look at this first, and it does not answer now." */
export const awayWords = (checks: readonly string[]): string => `The company wants ${checks.map(whoLooks).join(' and ')} to look at this first, and ${checks.length === 1 ? 'it does' : 'they do'} not answer now.`

/** A server of the company that has to look first does not answer, so the text did not go on. It passes: the operators have heard of it, and whoever runs the server repairs it. */
export class CheckAway extends NotNow {
  constructor(readonly checks: readonly string[]) {
    super(awayWords(checks))
  }
}

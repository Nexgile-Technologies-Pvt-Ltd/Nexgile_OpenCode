/** The test of a connection to an index (KBS-7), question by question as for each other kind, from what one look at the index gave. */
import { type ConnectionTest, NOBODY_ANSWERED, notTested, saidNo, saidYes, TestSheet } from '../../contracts/index.ts'
import { IndexAway, type IndexLook, StoreProblem } from '../../search/stores/index.ts'
import { SIGN_IN_NEEDED } from '../failure.ts'

/** These say that the store, or the service that gives access to it, does not take the secret, or that there is none. */
const NO_TO_THE_SIGN_IN: ReadonlySet<string> = new Set([SIGN_IN_NEEDED, 'no_login', 'no_secret', 'bad_secret', 'sign_in_not_possible'])
const NO_WAY_THERE: ReadonlySet<string> = new Set([...NOBODY_ANSWERED, 'timeout', 'away', 'proxy_refused', 'host_refused', 'canceled'])
const ONLY_READ = 'What of the index is ours is said by its settings: one that a company has already is only read. A test changes nothing.'

/** `isEncrypted`: there is a certificate on the way. `title`: of the store. `notMadeYet`: the Runtime is to make the index, and has not begun, so it cannot be there. */
export const testOfIndex = ({ notMadeYet = false, ...store }: { title: string; isEncrypted: boolean; notMadeYet?: boolean }, look: () => Promise<IndexLook>): Promise<ConnectionTest> =>
  testOfStore({ ...store, writes: ONLY_READ, ...(notMadeYet && { without: 'The Runtime makes the index as soon as a document has its vectors.' }) }, async () => {
    const { parts } = await look()
    return parts === null ? { message: 'The index can be read.' } : { message: `The index can be read: it has ${parts} parts.`, count: parts }
  })

/** `writes`: what a test says of writing, which it does not try. `without`: what it says when that what it looks for is not there yet, and need not be. */
export async function testOfStore({ title, isEncrypted, writes, without }: { title: string; isEncrypted: boolean; writes: string; without?: string }, look: () => Promise<{ message: string; count?: number }>): Promise<ConnectionTest> {
  const sheet = new TestSheet()
  sheet.set('no_write', notTested(writes))
  const begun = performance.now()
  const answers = (): void => {
    const ms = Math.max(1, Math.round(performance.now() - begun))
    sheet.set('reached', saidYes(`${title} answers in ${ms} ms.`, { ms }))
  }
  const encrypted = (): void => sheet.set('certificate', isEncrypted ? saidYes('The certificate is right.') : notTested('The connection is not encrypted, so there is no certificate.'))
  try {
    const { message, count } = await look()
    answers()
    encrypted()
    sheet.set('sign_in', saidYes(`${title} takes the account.`))
    sheet.set('can_read', saidYes(message, count === undefined ? {} : { count }))
  } catch (error) {
    if (!(error instanceof IndexAway) && !(error instanceof StoreProblem)) throw error
    const { code } = error
    if (NO_WAY_THERE.has(code)) sheet.set('reached', saidNo(error))
    else {
      answers()
      if (code === 'not_trusted') sheet.set('certificate', saidNo(error))
      else {
        encrypted()
        if (NO_TO_THE_SIGN_IN.has(code)) sheet.set('sign_in', saidNo(error))
        else if (code === 'no_index' && without !== undefined) {
          sheet.set('sign_in', saidYes(`${title} takes the account.`))
          sheet.set('can_read', saidYes(without))
        } else sheet.set('can_read', saidNo(error))
      }
    }
  }
  return sheet.result()
}

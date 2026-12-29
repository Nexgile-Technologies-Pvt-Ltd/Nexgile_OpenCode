/** The test of a connection to an index (KBS-7), question by question as for each other kind, from what one look at the index gave. */
import { type ConnectionTest, NOBODY_ANSWERED, notTested, saidNo, saidYes, TestSheet } from '../../contracts/index.ts'
import { IndexAway, type IndexLook, StoreProblem } from '../../search/stores/index.ts'
import { SIGN_IN_NEEDED } from '../failure.ts'

/** These say that the store, or the service that gives access to it, does not take the secret, or that there is none. */
const NO_TO_THE_SIGN_IN: ReadonlySet<string> = new Set([SIGN_IN_NEEDED, 'no_login', 'no_secret', 'bad_secret', 'sign_in_not_possible'])
const NO_WAY_THERE: ReadonlySet<string> = new Set([...NOBODY_ANSWERED, 'timeout', 'away', 'proxy_refused', 'canceled'])
const ONLY_READ = 'What of the index is ours is said by its settings: one that a company has already is only read. A test changes nothing.'

/** `isEncrypted`: there is a certificate on the way. `title`: of the store. `notMadeYet`: the Runtime is to make the index, and has not begun, so it cannot be there. */
export async function testOfIndex({ title, isEncrypted, notMadeYet = false }: { title: string; isEncrypted: boolean; notMadeYet?: boolean }, look: () => Promise<IndexLook>): Promise<ConnectionTest> {
  const sheet = new TestSheet()
  sheet.set('no_write', notTested(ONLY_READ))
  const begun = performance.now()
  const answers = (): void => {
    const ms = Math.max(1, Math.round(performance.now() - begun))
    sheet.set('reached', saidYes(`${title} answers in ${ms} ms.`, { ms }))
  }
  const encrypted = (): void => sheet.set('certificate', isEncrypted ? saidYes('The certificate is right.') : notTested('The connection is not encrypted, so there is no certificate.'))
  try {
    const { parts } = await look()
    answers()
    encrypted()
    sheet.set('sign_in', saidYes(`${title} takes the account.`))
    sheet.set('can_read', saidYes(parts === null ? 'The index can be read.' : `The index can be read: it has ${parts} parts.`, parts === null ? {} : { count: parts }))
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
        else if (code === 'no_index' && notMadeYet) {
          sheet.set('sign_in', saidYes(`${title} takes the account.`))
          sheet.set('can_read', saidYes('The Runtime makes the index as soon as a document has its vectors.'))
        } else sheet.set('can_read', saidNo(error))
      }
    }
  }
  return sheet.result()
}

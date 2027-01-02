/** The test of a connection to a server for files, one line for each question: is it there, is its key the right one, does it take the account, and does the folder open. */
import { type ConnectionTest, notAsked, notTested, saidNo, saidYes, type TestAsked, TestSheet, withOldOne } from '../../contracts/index.ts'
import { Deadline } from '../deadline.ts'
import { CallFailure, SIGN_IN_NEEDED } from '../failure.ts'
import { oldOf, orFailure, TEST_MS } from '../test-over-http.ts'
import { connectionIn, type SftpConnectorOptions } from './connector.ts'
import { RemoteFiles } from './files.ts'
import { Session, signInOf } from './session.ts'
import type { SftpSettings } from './settings.ts'

export async function testSftp(options: SftpConnectorOptions, { areaId, connection, signal: outer }: TestAsked): Promise<ConnectionTest> {
  const known = await orFailure(connectionIn(options, areaId, connection))
  if (known instanceof CallFailure) return notAsked(known)
  const { settings, secret, old } = known
  const system = `the system "${connection}"`
  const sheet = new TestSheet()
  // a file says who the account is and never what it may change, and a test leaves nothing behind
  sheet.set('no_write', notTested(settings.may_write === true ? 'Whether it can write is seen when the first file is put there.' : 'The settings let agents only read here.'))
  const deadline = new Deadline(TEST_MS, outer)
  let session: Session | null = null
  const now: { at: 'reached' | 'certificate' | 'sign_in' | 'can_read' } = { at: 'reached' }
  const begun = performance.now()
  try {
    const signIn = secret === null ? new CallFailure('not_sent', 'no_secret', 'The connection has no secret yet, so nobody can sign in.') : await orFailure(Promise.resolve().then(() => signInOf(settings, secret, system)))
    // without a secret that can be used, the server and its key are asked all the same
    session = await Session.open(settings, signIn instanceof CallFailure ? { password: '' } : signIn, {
      system, signal: deadline.signal,
      step(what) {
        if (what === 'reached') sheet.set('reached', saidYes('The server answers.', { ms: Math.round(performance.now() - begun) }))
        else sheet.set('certificate', saidYes('The server shows the key that the settings name.'))
        now.at = what === 'reached' ? 'certificate' : 'sign_in'
        if (what === 'known' && signIn instanceof CallFailure) throw signIn
      },
    })
    sheet.set('sign_in', saidYes('The server takes the account.'))
    now.at = 'can_read'
    const files = await RemoteFiles.open({ settings, system, signal: deadline.signal, leaves: () => {}, now: () => new Date(), betweenLooks: () => Promise.resolve() }, session)
    const { length: count } = await files.list({ folder: [] })
    sheet.set('can_read', saidYes(`The folder opens. It has ${count === 0 ? 'no files' : count === 1 ? 'one file' : `${count.toLocaleString('en-US')} files`}.`, { count }))
    return sheet.result()
  } catch (error) {
    const failure = error instanceof CallFailure ? error : deadline.outcomeOf(error, `The system "${connection}"`, { hasLeft: true, call: 'read' })
    if (!failure || !('message' in failure)) throw error
    const said = saidNo(failure)
    const before = now.at === 'sign_in' && failure.code === SIGN_IN_NEEDED && old ? { works: await worksWith(settings, old.value, system), until: (await oldOf(Promise.resolve({ old })))?.until ?? null } : null
    sheet.set(now.at, before ? withOldOne(said, before) : said)
    return sheet.result({ old: before })
  } finally {
    session?.destroy()
    deadline.done()
  }
}

async function worksWith(settings: SftpSettings, secret: string, system: string): Promise<boolean> {
  const deadline = new Deadline(TEST_MS)
  try {
    const session = await Session.open(settings, signInOf(settings, secret, system), { system, signal: deadline.signal })
    session.destroy()
    return true
  } catch {
    return false
  } finally {
    deadline.done()
  }
}

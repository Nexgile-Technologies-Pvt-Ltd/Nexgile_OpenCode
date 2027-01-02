/** A program of its own that sends an email as its settings say: only so it trusts the made-up certificate authority of a test (`NODE_EXTRA_CA_CERTS`). Each line that it reads is one try. */
import { createInterface } from 'node:readline'
import { microsoftMailer } from '../inbox-part.ts'
import { parseSettings, type MailSettings } from '../settings.ts'
import { ENV, SOUND } from './sound-settings.ts'

const [folder, mail] = process.argv.slice(2) as [string, string]
const settings = parseSettings(SOUND.replace('  folder: ./mail', `  ${mail}`), { folder, env: ENV })
const mailer = microsoftMailer(settings.mail as Extract<MailSettings, { kind: 'microsoft365' }>, { fetch, now: () => new Date(), env: process.env, folder })
const said = (work: Promise<void>): Promise<string> => work.then(() => 'works', (error: { code?: string; message: string }) => `${error.code}: ${error.message}`)
for await (const line of createInterface({ input: process.stdin })) {
  console.log(await said(line === 'check' ? mailer.check() : mailer.send({ id: line, to: 'mia@acme.test', subject: 'An approval waits', text: 'Text', reply: { nobody: 'Nobody reads replies' } })))
}
await mailer.close()

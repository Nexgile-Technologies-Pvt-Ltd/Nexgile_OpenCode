/**
 * A mailbox of Microsoft 365, which takes no password: the program gets a token as an application of the company and comes in with that. The mail server and the
 * sign-in are made up, over TLS and HTTP, and answer as https://learn.microsoft.com/en-us/exchange/client-developer/legacy-protocols/how-to-authenticate-an-imap-pop-smtp-application-by-using-oauth says.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startMailServer, type TestMailServer } from '@nexgile/agent-runtime/people/testing'
import { testCertificates } from '@nexgile/agent-runtime/telemetry/testing'
import { MadeUpService } from '@nexgile/agent-runtime/testing'

// each test waits for a program that it starts, which takes its time on a machine that does other work too
setDefaultTimeout(30_000)

const folder = mkdtempSync(join(tmpdir(), 'agent-runtime-mail-'))
const secret = join(folder, 'mail-secret')
/** The tokens that the sign-in has given, of which the mail server takes the last one alone. */
const given: string[] = []
const signIn = new MadeUpService(({ path, body }) => {
  const form = Object.fromEntries(new URLSearchParams(body))
  const isRight = path === '/tenant-1/oauth2/v2.0/token' && form.grant_type === 'client_credentials' && form.client_id === 'agents' && form.scope === 'https://outlook.office365.com/.default'
  if (!isRight || form.client_secret !== 'made-up-secret') return { status: 401, body: { error: 'invalid_client', error_description: 'AADSTS7000215: Invalid client secret provided.' } }
  given.push(`token-${given.length + 1}`)
  return { status: 200, body: { access_token: given.at(-1), expires_in: 3599 } }
})
let server: TestMailServer
let program: ReturnType<typeof start>

function start(mail: string) {
  const child = Bun.spawn([process.execPath, join(import.meta.dir, 'mail-without-password-program.ts'), folder, mail], {
    env: { ...process.env, NODE_EXTRA_CA_CERTS: join(folder, 'ca.pem') }, stdin: 'pipe', stdout: 'pipe', stderr: 'inherit',
  })
  const answers = child.stdout.pipeThrough(new TextDecoderStream()).getReader()
  return {
    async says(line: string): Promise<string> {
      child.stdin.write(`${line}\n`)
      child.stdin.flush()
      let text = ''
      while (!text.endsWith('\n')) {
        const { value, done } = await answers.read()
        if (done) throw new Error(`The program ended after "${text}"`)
        text += value
      }
      return text.trimEnd()
    },
    async stop() {
      child.stdin.end()
      await child.exited
    },
  }
}

beforeAll(async () => {
  const certificates = await testCertificates()
  writeFileSync(join(folder, 'ca.pem'), certificates.ca)
  ;[server] = await Promise.all([startMailServer({ ...certificates.server, later: true }), signIn.open()])
  program = start(`microsoft365: { mailbox: agents@acme.test, from: 'Agents <news@acme.test>', server: 'localhost:${new URL(server.url).port}', signInAddress: '${signIn.url}', access: { tenant: tenant-1, clientId: agents, secret: { file: mail-secret } } }`)
})
beforeEach(() => {
  server.reset()
  server.takes = (token) => token === given.at(-1)
  writeFileSync(secret, 'made-up-secret')
})
afterAll(async () => {
  await program.stop()
  await Promise.all([server.stop(), signIn.close()])
  rmSync(folder, { recursive: true, force: true })
})

test('the secret was mistyped: nobody asks the mail server, the words say where to look, and with the right one it goes on without a start', async () => {
  writeFileSync(secret, 'another-secret')
  const said = await program.says('check')
  expect(said).toBe('no_token: no_token: Azure does not let the Runtime in (HTTP 401, AADSTS7000215). The secret of the client is wrong. Azure shows its value only once, and the id beside it is not the secret. Look at "mail.microsoft365.access" in the settings.')
  expect(server.logins).toEqual([])
  writeFileSync(secret, 'made-up-secret')
  expect(await program.says('check')).toBe('works')
})

test('two emails: each comes in as the mailbox with the token, which is asked for once, and has the sender of the settings', async () => {
  const before = given.length
  expect([await program.says('n-1'), await program.says('n-2')]).toEqual(['works', 'works'])
  expect(given.length - before).toBeLessThanOrEqual(1)
  expect(server.logins).toEqual([{ user: 'agents@acme.test', token: given.at(-1)! }, { user: 'agents@acme.test', token: given.at(-1)! }])
  expect(server.mails).toHaveLength(2)
  expect(server.mails[0]).toContain('From: Agents <news@acme.test>')
})

test('a token that was taken back before its end: the email goes out with a new one', async () => {
  await program.says('check')
  given.push('token-of-nobody')
  expect(await program.says('n-3')).toBe('works')
  expect(server.mails).toHaveLength(1)
})

test('the mailbox does not let the application in: the code of the server comes through, and only one more token was asked for', async () => {
  server.takes = () => false
  const before = given.length
  expect(await program.says('n-4')).toStartWith('535_5_7_3: 535: 535 5.7.3 Authentication unsuccessful')
  expect(given.length - before).toBe(1)
  expect(server.mails).toEqual([])
})

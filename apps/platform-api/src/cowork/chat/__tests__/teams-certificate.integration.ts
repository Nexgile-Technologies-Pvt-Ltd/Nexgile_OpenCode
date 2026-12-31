/** DOR-6 (#2311): the bot of Teams signs in with a certificate in place of a secret. Run by `bun run test:platform` with TEST_DATABASE_URL. */
import { expect, setDefaultTimeout, test } from 'bun:test'
import { DEV_ENTRA } from '../../../../../../infra/dev/fake-apps.ts'
import { chatWorld } from '../../../../test/helpers/chat-world.ts'
import { makeCertificate, teamsChat } from '../../../../test/helpers/teams-chat.ts'

setDefaultTimeout(120_000)
const NOTE = { name: 'Rates 2027.csv', type: 'text/csv', bytes: new TextEncoder().encode('country,rate\nAT,20\n') }
const TASK = 'Repair the total of orders with a voucher'

test('a bot with a certificate opens files of the own chat, and its private key leaves the platform nowhere', async () => {
  const { pem, bundle } = await makeCertificate()
  const C = await chatWorld('teamscert', (now) => teamsChat(now, { pem, bundle }))
  try {
    await C.link(C.who.owner, C.T.P.owner)
    expect((await C.api(C.T.P.admin, 'GET', '/chat-programs')).body.items[0]).toMatchObject({ way: 'certificate', state: 'works' })
    const own = C.fake.own(C.who.owner)
    await C.hear(C.fake.write({ by: C.who.owner, in: own, text: `repo ${C.T.repos.app.name}` }))
    C.T.w.clock.now += 1_000
    await C.hear(C.fake.write({ by: C.who.owner, in: own, text: TASK, files: [NOTE] }))
    expect(C.T.starts.at(-1)!.files?.map(({ name, mediaType }) => [name, mediaType])).toEqual([[NOTE.name, 'text/csv']])
    const secret = bundle.split('\n').find((line) => line.length === 64)!
    expect(JSON.stringify(C.fake.teams.log)).not.toContain(secret)
    const answers = JSON.stringify([(await C.api(C.T.P.admin, 'GET', '/chat-programs')).body, (await C.api(C.T.P.admin, 'POST', '/chat-programs/prepare', { kind: 'teams', way: 'certificate', programId: C.programId })).body])
    expect(answers).not.toContain('PRIVATE KEY')
    // one that Microsoft does not know, and something that is none
    const { bundle: other } = await makeCertificate()
    const fields = { appId: DEV_ENTRA.bot.clientId, tenant: DEV_ENTRA.tenantId, certificate: other }
    expect(await C.connect({ programId: C.programId, fields })).toMatchObject({ status: 409, body: { error: { details: { reason: 'login', word: 'invalid_client' } } } })
    // a tenant and an app that are none, by number and by name, and a secret that has ended
    const bySecret = async (more: Record<string, string>) => {
      const { body: prepared } = await C.api(C.T.P.admin, 'POST', '/chat-programs/prepare', { kind: 'teams', way: 'secret' })
      const { status, body } = await C.api(C.T.P.admin, 'POST', '/chat-programs', { kind: 'teams', way: 'secret', programId: prepared.programId, fields: { appId: DEV_ENTRA.bot.clientId, tenant: DEV_ENTRA.tenantId, secret: DEV_ENTRA.bot.clientSecret, ...more } })
      return [status, body.error?.details?.word ?? body.error?.details?.[0]?.path]
    }
    const nobody = '0f1e2d3c-4b5a-4978-8695-a4b3c2d1e0f9'
    expect(await bySecret({ tenant: nobody })).toEqual([409, 'no_such_tenant'])
    expect(await bySecret({ tenant: 'nobody.example.test' })).toEqual([409, 'no_such_tenant'])
    expect(await bySecret({ appId: nobody })).toEqual([409, 'unauthorized_client'])
    expect(await bySecret({ secret: 'not-the-secret' })).toEqual([409, 'invalid_client'])
    await C.fake.teams.do('microsoft', 'app', { app: 'bot', secret_ended: true })
    expect(await bySecret({})).toEqual([409, 'secret_ended'])
    expect(await bySecret({ secret: nobody })).toEqual([400, 'body.fields.secret'])
    const wrong = await C.connect({ programId: C.programId, fields: { ...fields, certificate: 'MIIB something else' } })
    expect(wrong.status).toBe(400)
    expect(JSON.stringify(wrong.body)).toContain('body.fields.certificate')
    expect(JSON.stringify(wrong.body)).not.toContain('MIIB')
    expect((await C.api(C.T.P.admin, 'GET', '/chat-programs')).body.items[0]).toMatchObject({ way: 'certificate', state: 'works' })
  } finally {
    await C.close()
  }
})

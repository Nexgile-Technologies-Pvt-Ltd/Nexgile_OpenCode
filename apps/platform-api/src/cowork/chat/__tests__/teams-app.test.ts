/** The app file of Teams (DOR-6), held against the checker that Microsoft publishes, and what it asks for from which day on. */
import Ajv from 'ajv'
import draft04 from 'ajv/lib/refs/json-schema-draft-04.json'
import { describe, expect, test } from 'bun:test'
import { unzipSync } from 'fflate'
// https://developer.microsoft.com/en-us/json-schemas/teams/v1.31, as it was on 31 December 2026 (MIT, Microsoft), without what no file of ours uses
import published from '../../../../../../packages/agent-runtime/src/chat/teams/__tests__/teams-app.schema.json'
import { makeCertificate } from '../../../../test/helpers/teams-chat.ts'
import { placeInRoom } from '../kinds.ts'
import { TEAMS_RIGHTS, teamsAppFile, teamsManifest } from '../teams/app.ts'
import { TEAMS } from '../teams/kind.ts'

const OF = { appId: '1d0f1a52-0000-4000-8000-00000000000a', address: 'https://cowork.acme.test:8443/api/v1/webhooks/chat/0193', at: new Date('2027-01-14T23:59:00Z') }
const LATER = { ...OF, at: new Date('2027-01-15T00:00:00Z') }
const isRight = new Ajv({ schemaId: 'auto', format: false }).addMetaSchema(draft04).compile(published.manifest)
const rightsOf = (o: typeof OF) => (teamsManifest(o) as { authorization: { permissions: { resourceSpecific: Array<{ name: string }> } } }).authorization.permissions.resourceSpecific.map(({ name }) => name)

describe('the app file', () => {
  test.each([['of today', OF], ['with the right for files', LATER]])('%s: Microsoft’s own checker takes it', (_name, of) => {
    const files = unzipSync(teamsAppFile(of))
    expect(Object.keys(files).sort()).toEqual(['color.png', 'manifest.json', 'outline.png'])
    const manifest = JSON.parse(new TextDecoder().decode(files['manifest.json']!))
    isRight(manifest)
    expect(isRight.errors ?? []).toEqual([])
    expect(manifest).toEqual(JSON.parse(JSON.stringify(teamsManifest(of))))
    // the checker is no empty one
    expect(isRight({ ...manifest, composeExtensions: [{ ...manifest.composeExtensions[0], commands: [{ id: 'x' }] }] })).toBe(false)
  })

  test('asks for the files of the own chat from the day on which Teams takes that, and each right is explained', () => {
    expect(rightsOf(OF)).toEqual(['ChannelMessage.Read.Group'])
    expect(rightsOf(LATER)).toEqual(['ChannelMessage.Read.Group', 'File.ReadWriteSelected.User'])
    for (const name of rightsOf(LATER)) expect(TEAMS_RIGHTS.map((one) => one.name) as string[]).toContain(name)
    expect(TEAMS.rights).toEqual(TEAMS_RIGHTS)
  })

  test('no secret and no way to the door stand in it, and a newer one has a higher number', () => {
    const text = JSON.stringify(teamsManifest(OF))
    expect(text).not.toContain('webhooks')
    expect(text).toContain('"websiteUrl":"https://cowork.acme.test:8443"')
    const numberOf = (o: typeof OF) => (teamsManifest(o) as { version: string }).version.split('.').map(Number)
    const [before, after] = [numberOf(OF), numberOf(LATER)]
    expect(after[1]! > before[1]! || (after[1] === before[1] && after[2]! > before[2]!)).toBe(true)
  })
})

describe('what one can see of a field without asking Microsoft', () => {
  const problemOf = (way: 'secret' | 'certificate', name: string, value: string, now = new Date('2026-12-31T00:00:00Z')) => TEAMS.ways.find((one) => one.way === way)!.problem!(name, value, now)

  test.each([
    ['appId', OF.appId, null], ['appId', 'nexgile', 'This is no Microsoft App ID'], ['appId', `${OF.appId}0`, 'This is no Microsoft App ID'],
    ['tenant', OF.appId, null], ['tenant', 'contoso.onmicrosoft.com', null], ['tenant', 'https://contoso.com', 'This is no tenant'], ['tenant', 'fabrikam', 'This is no tenant'], ['tenant', '../common', 'This is no tenant'],
    ['secret', 'abc~8Q.made-up', null], ['secret', OF.appId, 'This is the number of the secret'], ['secret', 'two words', 'There is a space'],
  ])('%s %s', (name, value, said) => {
    const found = problemOf('secret', name, value)
    if (said === null) expect(found).toBeNull()
    else expect(found).toStartWith(said)
    // what somebody typed is not repeated
    expect(found ?? '').not.toContain(value)
  })

  test('a certificate: whole, with its key, and not one that ended', async () => {
    const { bundle, pem } = await makeCertificate()
    expect(problemOf('certificate', 'certificate', bundle, new Date())).toBeNull()
    expect(problemOf('certificate', 'certificate', pem, new Date())).toContain('key')
    expect(problemOf('certificate', 'certificate', bundle, new Date('2040-01-01T00:00:00Z'))).toMatch(/^This certificate ended on 20\d\d-\d\d-\d\d\. Make a new one\.$/)
  })
})

describe('where the page and what the platform says first lead to', () => {
  const pageOf = (state: 'login' | 'missing', word: string | null) => TEAMS.appPage!({ settings: { way: 'secret', appId: OF.appId, tenantId: 't' }, state, word } as never, undefined)

  test('a login that ended: to the secrets of the app in Microsoft Entra; an app that an administrator blocked: to the admin center; a consent: nowhere', () => {
    expect(pageOf('login', 'invalid_client')).toStartWith('https://entra.microsoft.com/#view/')
    expect(pageOf('login', 'invalid_client')).toContain(OF.appId)
    expect(pageOf('login', 'BotDisabledByAdmin')).toBe('https://admin.teams.microsoft.com/policies/manage-apps')
    expect(pageOf('missing', 'ChannelMessage.Read.Group')).toBeNull()
  })

  test('a channel and a group chat can be told something first, a private channel of a team cannot: no bot can write there', () => {
    const [team, channel] = ['19:team@thread.tacv2', '19:bugs@thread.tacv2']
    expect(JSON.parse(placeInRoom('teams', { outsideId: `${team}/${channel}`, isPrivate: false })!)).toEqual([channel, team])
    expect(JSON.parse(placeInRoom('teams', { outsideId: '19:refunds@thread.v2', isPrivate: true })!)).toEqual(['19:refunds@thread.v2'])
    expect(placeInRoom('teams', { outsideId: `${team}/${channel}`, isPrivate: true })).toBeNull()
    expect(placeInRoom('teams-of-somebody', { outsideId: channel, isPrivate: false })).toBeNull()
  })
})

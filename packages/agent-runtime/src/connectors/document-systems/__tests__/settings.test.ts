import { describe, expect, test } from 'bun:test'
import { selfSignedClient } from '../../../../../../infra/dev/certificates.ts'
import { aboutSystem, SYSTEM_NAMES } from '../../../knowledge-sources/document-system.ts'
import { checkSecret } from '../sign-in.ts'
import { baseOfConfluence, documentSystemProblem, type DocumentSystemSettings, FIELDS_OF_SYSTEM, siteOf, WAYS_OF_SYSTEM } from '../settings.ts'

const SITE = 'https://fabrikam.sharepoint.com/sites/it-service'
const TENANT = { tenant: 'fabrikam.onmicrosoft.test', client_id: '7c1d5f0e-0000-4000-a000-0000000000aa' }
const [sharepoint, drive, cloud, own, notion] = [
  { system: 'sharepoint', ...TENANT, sites: [SITE], sign_in: 'certificate' }, { system: 'google_drive', sign_in: 'key' }, { system: 'confluence', url: 'https://acme.atlassian.net', sign_in: 'token' },
  { system: 'confluence_data_center', url: 'https://confluence.acme.test/wiki', sign_in: 'token' }, { system: 'notion', sign_in: 'token' },
] as const

describe('the settings of a document system', () => {
  test('each system has its own fields and its own ways to sign in', () => {
    const good = [
      sharepoint, { ...sharepoint, sign_in: 'secret' }, { ...sharepoint, sites: [SITE, 'https://fabrikam.sharepoint.com', 'https://fabrikam.sharepoint.com/teams/board'] },
      { system: 'sharepoint', sites: [SITE], sign_in: 'machine' }, { system: 'sharepoint', sites: [SITE], sign_in: { machine: { identity: TENANT.client_id } } },
      drive, cloud, { ...cloud, email: 'reader@acme.test' }, own, { ...own, tls: 'verify', ca: selfSignedClient().certificate }, notion,
    ]
    expect(good.map(documentSystemProblem)).toEqual(good.map(() => null))
  })

  test('what does not fit is said with the field and what to write there', () => {
    const wrong: Array<[object, string]> = [
      [{ sign_in: 'key' }, 'Write one of: sharepoint, google_drive'],
      [{ system: 'dropbox', sign_in: 'key' }, 'Write one of: sharepoint, google_drive'],
      [{ system: 'google_drive' }, 'Say how the Runtime signs in'],
      [{ ...drive, sign_in: 'token' }, 'Google Drive is not signed in to in this way. Write one of: key'],
      [{ ...drive, sites: [SITE] }, 'Google Drive has nothing of the kind'],
      [{ ...notion, url: 'https://acme.example.com' }, 'Notion has nothing of the kind'],
      [{ ...sharepoint, sites: undefined }, 'Name at least one site'],
      [{ ...sharepoint, sites: [] }, 'Name at least one site'],
      [{ ...sharepoint, sites: ['https://files.acme.test/sites/it'] }, 'This is not the address of a site'],
      [{ ...sharepoint, sites: ['http://fabrikam.sharepoint.com/sites/it'] }, 'sites'],
      // another one's host that only looks like it
      [{ ...sharepoint, sites: ['https://fabrikam.sharepoint.com.evil.test/sites/it'] }, 'This is not the address of a site'],
      [{ ...sharepoint, sites: [SITE, `${SITE.toUpperCase().replace('HTTPS', 'https')}/Documents/`] }, 'This site stands here twice'],
      [{ ...sharepoint, sites: [`${SITE}?web=1`] }, 'Leave out "?"'],
      [{ ...sharepoint, tenant: undefined }, 'Write the id of the tenant'],
      [{ ...sharepoint, client_id: undefined }, 'Write the client id of the app'],
      [{ ...sharepoint, sign_in: 'machine' }, 'The machine has an identity of its own'],
      [{ ...cloud, url: undefined }, 'Write the address'],
      [{ ...cloud, url: 'https://confluence.acme.test' }, 'One on machines of the company is "confluence_data_center"'],
      [{ ...cloud, url: 'https://acme.atlassian.net.evil.test' }, 'This is not the address of a Confluence in the cloud'],
      [{ ...cloud, tls: 'verify' }, 'Confluence has nothing of the kind'],
      [{ ...own, email: 'reader@acme.test' }, 'Confluence Data Center has nothing of the kind'],
      [{ ...own, url: 'http://confluence.acme.test' }, 'tls'],
      [{ ...own, url: 'https://reader:word@confluence.acme.test' }, 'url'],
      [{ ...own, ca: 'ca.pem' }, 'ca'],
      [{ ...own, password: 'word' }, 'password'],
    ]
    for (const [settings, said] of wrong) expect([settings, documentSystemProblem(JSON.parse(JSON.stringify(settings)))]).toEqual([settings, expect.stringContaining(said)])
  })

  test('every system says which fields it has, and the page asks for no other', () => {
    expect([Object.keys(FIELDS_OF_SYSTEM), Object.keys(WAYS_OF_SYSTEM)]).toEqual([[...SYSTEM_NAMES], [...SYSTEM_NAMES]])
    expect(SYSTEM_NAMES.filter((name) => !aboutSystem(name).hasRights)).toEqual(['notion'])
  })
})

test('one address for each site, whatever stands behind it', () => {
  expect([`${SITE}/`, `${SITE}/Shared Documents/Forms/AllItems.aspx`, 'https://FABRIKAM.sharepoint.com/Sites/IT-Service'].map(siteOf)).toEqual([SITE, SITE, SITE])
  expect(['https://fabrikam.sharepoint.com/', 'https://fabrikam.sharepoint.com/Documents', 'https://fabrikam.sharepoint.com/sites'].map(siteOf)).toEqual(Array(3).fill('https://fabrikam.sharepoint.com'))
  expect(siteOf('https://fabrikam.sharepoint.com/teams/it-service')).not.toBe(SITE)
})

test('Confluence in the cloud always lies below "/wiki", and one of the company where it was put', () => {
  expect(baseOfConfluence({ system: 'confluence', url: 'https://acme.atlassian.net/wiki/spaces/IT' })).toBe('https://acme.atlassian.net/wiki')
  expect(['https://confluence.acme.test', 'https://confluence.acme.test/', 'https://acme.test/confluence//'].map((url) => baseOfConfluence({ system: 'confluence_data_center', url }))).toEqual(['https://confluence.acme.test', 'https://confluence.acme.test', 'https://acme.test/confluence'])
})

describe('what somebody gives as the secret is looked at before it is kept', () => {
  const { certificate, key } = selfSignedClient()
  const problem = (settings: object, secret: string): string | null => {
    try {
      checkSecret(settings as DocumentSystemSettings, secret)
      return null
    } catch (error) {
      return (error as Error).message
    }
  }

  test('a certificate needs its key', () => {
    expect(problem(sharepoint, `${certificate}\n${key}`)).toBeNull()
    expect(problem(sharepoint, JSON.stringify({ certificate: `${certificate}\n${key}` }))).toBeNull()
    expect(problem(sharepoint, certificate)).toStartWith('The certificate with its key ')
    expect(problem(sharepoint, key)).toStartWith('The certificate with its key ')
    // of two that do not belong together
    expect(problem(sharepoint, `${certificate}\n${selfSignedClient().key}`)).toStartWith('The certificate with its key ')
    expect(problem(sharepoint, 'word')).toStartWith('The certificate with its key ')
  })

  test('the whole file of a service account', () => {
    const file = { type: 'service_account', client_email: 'reader@project.iam.gserviceaccount.com', private_key: key, private_key_id: 'abc' }
    expect(problem(drive, JSON.stringify(file))).toBeNull()
    for (const wrong of [key, '{}', JSON.stringify({ ...file, type: 'authorized_user' }), JSON.stringify({ ...file, client_email: 'mia@acme.test' }), JSON.stringify({ ...file, private_key: undefined })])
      expect(problem(drive, wrong)).toBe('This is not the key of a service account. Google Cloud makes it as a JSON file, and its whole text is needed.')
    const broken = problem(drive, JSON.stringify({ ...file, private_key: 'MARKER-KEY' }))
    expect(broken).toStartWith('The key in the file of the service account ')
    expect(broken).not.toContain('MARKER')
  })

  test('a token that can be sent, and the key of an organisation beside it', () => {
    expect([problem(cloud, 'ATATT-word'), problem(cloud, JSON.stringify({ token: 'word', organisation_key: 'key' })), problem(own, 'word'), problem(notion, 'ntn_word')]).toEqual([null, null, null, null])
    for (const settings of [cloud, own, notion]) expect(problem(settings, 'a word\nwith two lines')).toBe('The secret has a sign in it that cannot be sent.')
    expect(problem(cloud, JSON.stringify({ token: 'word', organisation_key: 'a\nb' }))).toBe('The secret has a sign in it that cannot be sent.')
  })
})

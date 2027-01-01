/** The object store as the settings name it, with the identity that the cloud gives to a pod: made-up services over HTTP. No database. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MadeUpService } from '@nexgile/agent-runtime/testing'
import { errorWords } from '../log.ts'
import { objectsForCommand } from '../objects-part.ts'
import { parseSettings } from '../settings.ts'
import { ENV, SOUND } from './sound-settings.ts'

const folder = mkdtempSync(join(tmpdir(), 'agent-runtime-objects-'))
/** Keeps one object, and says who may come. */
const storage = new MadeUpService(({ method, headers }) => {
  const asked = headers.authorization ?? ''
  const isKnown = asked === 'Bearer pod-token' || (asked.startsWith('AWS4-HMAC-SHA256 Credential=ASIAMADEUP/') && headers['x-amz-security-token'] === 'made-up-session')
  return isKnown ? { status: method === 'PUT' ? 201 : 200, body: 'kept' } : { status: 403, headers: { 'x-ms-error-code': 'AuthenticationFailed' } }
})
const cloud = new MadeUpService(({ path, headers, body }) => {
  if (path === '/role') return headers.authorization === 'made-up-pod' ? { status: 200, body: { AccessKeyId: 'ASIAMADEUP', SecretAccessKey: 'hidden-word', Token: 'made-up-session', Expiration: new Date(Date.now() + 3_600_000).toISOString() } } : { status: 403 }
  const form = new URLSearchParams(body)
  return path === '/tenant-1/oauth2/v2.0/token' && form.get('scope') === 'https://storage.azure.com/.default' && form.get('client_assertion') === 'made-up-pod-token' ? { status: 200, body: { access_token: 'pod-token', expires_in: 3599 } } : { status: 401, body: { error: 'invalid_client' } }
})
const AWS = ['AWS_CONTAINER_CREDENTIALS_FULL_URI', 'AWS_CONTAINER_AUTHORIZATION_TOKEN', 'AWS_EC2_METADATA_DISABLED', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_PROFILE', 'AWS_CONFIG_FILE', 'AWS_SHARED_CREDENTIALS_FILE'] as const
const before = Object.fromEntries(AWS.map((name) => [name, process.env[name]]))
/** What the library of AWS finds in the environment of this process, and nothing of the machine that runs the tests. */
const pod = (given: Partial<Record<(typeof AWS)[number], string>>) => {
  for (const name of AWS) delete process.env[name]
  Object.assign(process.env, { AWS_EC2_METADATA_DISABLED: 'true', AWS_CONFIG_FILE: '/dev/null', AWS_SHARED_CREDENTIALS_FILE: '/dev/null', ...given })
}
beforeAll(() => Promise.all([storage.open(), cloud.open()]))
afterAll(async () => {
  for (const name of AWS) if (before[name] === undefined) delete process.env[name]
  else process.env[name] = before[name]
  await Promise.all([storage.close(), cloud.close()])
  rmSync(folder, { recursive: true, force: true })
})

const settings = (objects: string) => parseSettings(SOUND.replace('  folder: ./objects', `  ${objects}`), { folder, env: ENV })
/** What the log says of it. */
const reason = async (objects: string): Promise<unknown> => (await objectsForCommand(settings(objects), {})).values.check().then(() => 'works', (err: unknown) => errorWords(err).objectStore)
const checked = async (objects: string): Promise<string> => (await objectsForCommand(settings(objects), {})).values.check().then(() => 'works', (err: Error) => err.message)

describe('the object store of the settings', () => {
  test('a bucket with the role of the pod: with its key, its session, and a signature for each request', async () => {
    const s3 = `s3: { bucket: agents, region: eu-central-1, endpoint: '${storage.url}', access: machine }`
    pod({ AWS_CONTAINER_CREDENTIALS_FULL_URI: `${cloud.url}/role`, AWS_CONTAINER_AUTHORIZATION_TOKEN: 'made-up-pod' })
    expect(await checked(s3)).toBe('works')
    pod({})
    expect(await checked(s3)).toMatch(/^The object store \(S3\) cannot be asked: this machine has no identity in AWS \(\w+\)\. Look at "objects\.s3\.access" in the settings\.$/)
  })

  test('a container of Azure with the account of the pod', async () => {
    writeFileSync(join(folder, 'pod-token'), 'made-up-pod-token\n')
    const azure = (tokenFile: string) => `azure: { address: '${storage.url}', container: agents, signInAddress: '${cloud.url}', access: { tenant: tenant-1, clientId: client-1, tokenFile: ${tokenFile} } }`
    expect(await checked(azure('pod-token'))).toBe('works')
    expect(await checked(azure('not-there'))).toContain('The file not-there cannot be read')
    writeFileSync(join(folder, 'other-token'), 'of another pod')
    expect(await reason(azure('other-token'))).toBe('Azure does not let the Runtime in (HTTP 401, invalid_client). Look at "objects.azure.access" in the settings.')
    expect(await checked(azure('other-token'))).toBe('The object store (Azure Blob Storage) cannot be asked: Azure does not let the Runtime in (HTTP 401, invalid_client). Look at "objects.azure.access" in the settings.')
  })

  test('the copies of the lists have a place and an identity of their own', async () => {
    pod({})
    const text = SOUND.replace('encryptionKeys:', `record:\n  copies:\n    s3: { bucket: audit, region: eu-central-1, endpoint: '${storage.url}', access: machine }\nencryptionKeys:`)
    const { values, copies } = await objectsForCommand(parseSettings(text, { folder, env: ENV }), {})
    expect([values.kind, copies?.kind]).toEqual(['folder', 's3'])
    await expect(copies!.check()).rejects.toThrow('Look at "record.copies.s3.access" in the settings.')
  })
})

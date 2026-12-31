import { afterEach, describe, expect, it } from 'bun:test'
import { setExtraCommandEnv } from '../extra-env.ts'
import { SESSION_IDENTITY_ENV } from '../../sandbox/session-identity.ts'
import { answersWithFileText, createSecretMask, maskCloudSignIns, maskTexts, namedSecrets, sessionSecretMask, SECRET_ENV_NAMES_ENV } from '../secret-output.ts'

afterEach(() => setExtraCommandEnv(null))

const DEPLOY = 'nw-7Q2x-demo-A41c'

describe('createSecretMask', () => {
  const mask = (secrets: Record<string, string>, text: string) => createSecretMask(secrets)?.(text) ?? text

  it('names the variable in the place of its value, wherever it is printed', () => {
    expect(mask({ DEPLOY_TOKEN: DEPLOY }, `DEPLOY_TOKEN=${DEPLOY}\nAuthorization: Bearer ${DEPLOY}`)).toBe('DEPLOY_TOKEN=[secret DEPLOY_TOKEN]\nAuthorization: Bearer [secret DEPLOY_TOKEN]')
  })

  it('knows a value in JSON, in a URL, and with the line end a file added', () => {
    expect(mask({ PASSWORD: 'a"b\\c/d e&1' }, JSON.stringify({ password: 'a"b\\c/d e&1' }))).toBe('{"password":"[secret PASSWORD]"}')
    expect(mask({ PASSWORD: 'p@ss/w0rd' }, 'https://me:p%40ss%2Fw0rd@host')).toBe('https://me:[secret PASSWORD]@host')
    expect(mask({ TOKEN: `${DEPLOY}\n` }, `${DEPLOY} ok`)).toBe('[secret TOKEN] ok')
  })

  it('knows a value in base64, alone and inside a Basic header, whatever stands before and after it (#1241)', () => {
    const base64 = (text: string) => Buffer.from(text).toString('base64')
    expect(mask({ TOKEN: DEPLOY }, `token: ${base64(DEPLOY)}`)).toBe('token: [secret TOKEN]')
    for (const user of ['', 'b', 'ci', 'bot', 'build']) {
      for (const after of ['', '\n', '!!']) {
        const masked = mask({ TOKEN: DEPLOY }, `> Authorization: Basic ${base64(`${user}:${DEPLOY}${after}`)}`)
        // Beside the mark stand the name, what came after the value, and at most a part of the value's first and last byte
        const [before = '', rest = ''] = masked.slice('> Authorization: Basic '.length).split('[secret TOKEN]')
        expect(Buffer.from(before, 'base64').toString('latin1')).toBe(`${user}:`)
        expect(rest.length).toBeLessThanOrEqual(6)
      }
    }
    // The spelling of web addresses and JWTs
    expect(mask({ TOKEN: '~~~???>>>~~~' }, Buffer.from('~~~???>>>~~~').toString('base64url'))).toStartWith('[secret TOKEN]')
  })

  it('masks every line of a key file, but not the lines all key files have', () => {
    const key = '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0\nBAQEFAASCBKcwggSjAgEAAo\n-----END PRIVATE KEY-----' // gitleaks:allow: a test value, not a secret (OPS-05)
    expect(mask({ KEY: key }, key)).toBe('[secret KEY]')
    expect(mask({ KEY: key }, '  BAQEFAASCBKcwggSjAgEAAo\n-----END PRIVATE KEY-----')).toBe('  [secret KEY]\n-----END PRIVATE KEY-----')
  })

  it('leaves what ordinary text holds: short values and plain words', () => {
    for (const value of ['', 'true', '8080', 'postgres', 'changeme', 'production']) expect(createSecretMask({ VALUE: value })).toBeNull()
    expect(createSecretMask({ VALUE: 'postgres1' })).not.toBeNull()
  })

  it('replaces the longer of two values that hold one another, and reads a value with $ as it is', () => {
    expect(mask({ SHORT: 'abcd1234', LONG: 'abcd1234-efgh' }, 'abcd1234-efgh abcd1234')).toBe('[secret LONG] [secret SHORT]')
    expect(mask({ 'A': '$&$1.*+?^(8' }, 'x $&$1.*+?^(8 y')).toBe('x [secret A] y')
  })
})

describe('sessionSecretMask', () => {
  it('has the workspace\'s secrets and the project\'s, and not its ordinary variables', () => {
    setExtraCommandEnv(() => ({ WORKSPACE_TOKEN: 'workspace-token-1' }))
    const mask = sessionSecretMask({ PROJECT_KEY: 'project-key-22', REGION: 'eu-central-1', [SECRET_ENV_NAMES_ENV]: 'PROJECT_KEY,GONE' })!
    expect(mask('workspace-token-1 project-key-22 eu-central-1')).toBe('[secret WORKSPACE_TOKEN] [secret PROJECT_KEY] eu-central-1')
  })

  it('is absent where there are none, as on the desktop without a project', () => {
    expect(sessionSecretMask(undefined)).toBeNull()
    expect(sessionSecretMask({ NEXGILE_WORKSPACE_PATH: '/somewhere/long' })).toBeNull()
    expect(namedSecrets({ [SECRET_ENV_NAMES_ENV]: '' })).toEqual({})
  })
})

describe('the sign-ins to cloud accounts (MCH-13)', () => {
  const token = (claims: object) => [{ alg: 'RS256', typ: 'JWT', kid: 'one' }, claims].map(part => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.') + '.c2lnbmF0dXJl_-A'
  const ours = { iss: 'https://id.nexgile.example', sub: 'org:acme-dev:repo:acme/shop-demo:branch:main', aud: 'sts.amazonaws.com', organization_id: '01a2cd56-8a55-75b1-9acc-c96109514b74', started_by: 'person' }

  it('hides each token that a command prints, also one for work from outside, and leaves the tokens of others', () => {
    const others = [token({ ...ours, sub: 'somebody' }), token({ sub: 'org:acme-dev', iss: 'another' }), 'eyJub3Q.eyJhLXRva2Vu.x', 'eyJ']
    expect(maskCloudSignIns(`token=${token(ours)}\n"${token({ ...ours, sub: `outside:${ours.sub}`, started_by: 'outside' })}", ${others.join(' ')}`)).toBe(`token=[secret cloud sign-in]\n"[secret cloud sign-in]", ${others.join(' ')}`)
  })

  it('belongs to the mask of a session where there are such sign-ins, with and without a secret beside it', () => {
    const before = process.env[SESSION_IDENTITY_ENV]
    try {
      process.env[SESSION_IDENTITY_ENV] = '/tmp/.nexgile-cloud'
      expect(sessionSecretMask(undefined)!(token(ours))).toBe('[secret cloud sign-in]')
      expect(sessionSecretMask({ PROJECT_KEY: 'project-key-22', [SECRET_ENV_NAMES_ENV]: 'PROJECT_KEY' })!(`project-key-22 ${token(ours)}`)).toBe('[secret PROJECT_KEY] [secret cloud sign-in]')
      delete process.env[SESSION_IDENTITY_ENV]
      expect(sessionSecretMask(undefined)).toBeNull()
    } finally {
      if (before === undefined) delete process.env[SESSION_IDENTITY_ENV]
      else process.env[SESSION_IDENTITY_ENV] = before
    }
  })
})

describe('maskTexts', () => {
  const mask = createSecretMask({ TOKEN: DEPLOY })!

  it('keeps the shape of a result, and the object itself when nothing changes', () => {
    const image = new Uint8Array([1, 2])
    const result = { stdout: `t=${DEPLOY}`, code: 1, blocks: [{ type: 'text', text: DEPLOY }, null], image }
    expect(maskTexts(result, mask)).toEqual({ stdout: 't=[secret TOKEN]', code: 1, blocks: [{ type: 'text', text: '[secret TOKEN]' }, null], image })
    const clean = { stdout: 'nothing', blocks: ['here'] }
    expect(maskTexts(clean, mask)).toBe(clean)
  })
})

describe('answersWithFileText', () => {
  it('is true for the tools an edit has to agree with', () => {
    expect(['Read', 'Edit', 'Grep'].map(answersWithFileText)).toEqual([true, true, true])
    expect(['Bash', 'BashOutput', 'mcp__github__search', undefined].map(answersWithFileText)).toEqual([false, false, false, false])
  })
})

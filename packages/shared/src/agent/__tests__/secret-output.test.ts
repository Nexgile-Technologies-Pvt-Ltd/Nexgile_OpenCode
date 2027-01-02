import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgetReplacedSecrets, noteReplacedSecrets, setExtraCommandEnv } from '../extra-env.ts'
import { SESSION_IDENTITY_ENV } from '../../sandbox/session-identity.ts'
import { OWN_SECRETS_FILES, OWN_SECRETS_ROOT_ENV } from '../../sandbox/session-secrets.ts'
import { answersWithFileText, createSecretMask, maskCloudSignIns, MaskedStream, maskTexts, namedSecrets, ownSecretMask, sessionSecretMask, SECRET_ENV_NAMES_ENV } from '../secret-output.ts'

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

  // Each line is what the program printed for this value (bash 5.2, dash, Python 3.12, Node 22, PHP 8.3, Ruby 3.2), not what we think it prints
  it('knows a value with special signs as each program spells it', () => {
    const value = 'p@ss w/rd$1\'x"&<>\\é!~(a)*+='
    const printed = {
      'bash: export -p, set, %q': String.raw`declare -x V=$'p@ss w/rd$1\'x"&<>\\\303\251!~(a)*+='`,
      'bash: set -x': '+ : \'p@ss w/rd$1\'\\\'\'x"&<>\\é!~(a)*+=\'',
      'dash: export -p, Python: shlex': 'export V=\'p@ss w/rd$1\'"\'"\'x"&<>\\é!~(a)*+=\'',
      'Python: repr, PHP: var_export': '\'p@ss w/rd$1\\\'x"&<>\\\\é!~(a)*+=\'',
      'Python: bytes': String.raw`b'p@ss w/rd$1\'x"&<>\\\xc3\xa9!~(a)*+='`,
      'Python: json': String.raw`"p@ss w/rd$1'x\"&<>\\\u00e9!~(a)*+="`,
      'PHP: json_encode': String.raw`"p@ss w\/rd$1'x\"&<>\\\u00e9!~(a)*+="`,
      'Node: inspect': '[ `p@ss w/rd$1\'x"&<>\\\\é!~(a)*+=` ]',
      'Node: URLSearchParams': 'v=p%40ss+w%2Frd%241%27x%22%26%3C%3E%5C%C3%A9%21%7E%28a%29*%2B%3D',
      'Node: the password of a URL': "http://:p%40ss%20w%2Frd$1'x%22&%3C%3E%5C%C3%A9!~(a)*+%3D@h/",
      'Node: encodeURI': "p@ss%20w/rd$1'x%22&%3C%3E%5C%C3%A9!~(a)*+=",
      'Python: quote': 'p%40ss%20w/rd%241%27x%22%26%3C%3E%5C%C3%A9%21~%28a%29%2A%2B%3D',
      'Python: quote_plus': 'p%40ss+w%2Frd%241%27x%22%26%3C%3E%5C%C3%A9%21~%28a%29%2A%2B%3D',
      'PHP: urlencode': 'p%40ss+w%2Frd%241%27x%22%26%3C%3E%5C%C3%A9%21%7E%28a%29%2A%2B%3D',
      'small letters': 'p%40ss%20w%2frd%241%27x%22%26%3c%3e%5c%c3%a9%21~%28a%29%2a%2b%3d',
      'Python: html.escape': 'p@ss w/rd$1&#x27;x&quot;&amp;&lt;&gt;\\é!~(a)*+=',
      'PHP: htmlspecialchars': 'p@ss w/rd$1&#039;x&quot;&amp;&lt;&gt;\\é!~(a)*+=',
      'Ruby: inspect': '"p@ss w/rd$1\'x\\"&<>\\\\é!~(a)*+="',
    }
    for (const [program, text] of Object.entries(printed)) {
      const masked = mask({ V: value }, text)
      expect({ program, isHidden: masked.includes('[secret V]'), rest: /p(?:@|%40)ss|\(a\)|%28a/i.test(masked) }).toEqual({ program, isHidden: true, rest: false })
    }
    // plain signs alone: bash takes other quotes
    expect(mask({ V: 'pa$$w0rd"x`y' }, String.raw`declare -x V="pa\$\$w0rd\"x\`y"`)).toBe('declare -x V="[secret V]"')
    expect(mask({ V: 'pa$$ w0rd;{x}' }, String.raw`pa\$\$\ w0rd\;\{x\}`)).toBe('[secret V]')
    // the key of a cloud account has slashes, which PHP writes with a sign before them
    expect(mask({ KEY: 'wJalr/demo/K7MDENG+bPx' }, String.raw`{"secret":"wJalr\/demo\/K7MDENG+bPx"}`)).toBe('{"secret":"[secret KEY]"}')
    expect(mask({ V: 'tag<b>&1234' }, String.raw`{"v":"tag\u003cb\u003e\u00261234"}`)).toBe('{"v":"[secret V]"}')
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

describe('a text that a tool cut', () => {
  const mask = createSecretMask({ TOKEN: DEPLOY, KEY: 'line-one-of-the-key-0001\nline-two-of-the-key-0002' })!
  const LONG = 'some text '.repeat(200)

  it('shows nothing of a value at the place of the cut, before the line that says so and without one', () => {
    for (const note of ['', '\n', '\n\n[Showing lines 1-20 of 400. Full output: /tmp/a.log]', '\n... [1,234 characters truncated] ...', '\n[Truncated]\n']) {
      expect(mask(`${LONG}${DEPLOY.slice(0, -1)}${note}`)).toBe(`${LONG}[secret TOKEN]${note}`)
      expect(mask(`${LONG}line-one-of-the-key-0001\nline-two-of-the-k${note}`)).toBe(`${LONG}[secret KEY]${note}`)
    }
    expect(mask(`${DEPLOY.slice(1)} ${LONG}`)).toBe(`[secret TOKEN] ${LONG}`)
    expect(mask(`of-the-key-0001\nline-two-of-the-key-0002 ${LONG}`)).toBe(`[secret KEY] ${LONG}`)
  })

  it('keeps what only looks a little like it, and a short text, which nobody cut', () => {
    for (const text of [`${LONG}${DEPLOY.slice(0, 15)}`, `${DEPLOY.slice(-15)} ${LONG}`, DEPLOY.slice(0, -1), `${LONG} nw-7Q2x-demo-A41x`, `a ${DEPLOY.slice(1)} ${LONG}`]) expect(mask(text)).toBe(text)
  })
})

describe('MaskedStream', () => {
  const secrets = { TOKEN: DEPLOY, LONGER: `${DEPLOY}-and-more`, PASSWORD: 'p@ss/w0rd' }
  const inPieces = (text: string, size: number, mask = createSecretMask(secrets)) => {
    const stream = new MaskedStream(() => mask)
    const pieces = Array.from({ length: Math.ceil(text.length / size) }, (_, i) => text.slice(i * size, (i + 1) * size))
    return pieces.map(piece => stream.write(piece)).join('') + stream.end()
  }

  it('hides the same as in the whole text, however small the pieces are', () => {
    for (const text of [`a ${DEPLOY} b ${DEPLOY}-and-more c p%40ss%2Fw0rd`, `${DEPLOY}-and-mor`, `${DEPLOY}${DEPLOY}`, 'nw-7Q2 nw-7Q2x-demo', Buffer.from(`ci:${DEPLOY}`).toString('base64'), '', 'nothing']) {
      for (let size = 1; size <= text.length + 1; size++) expect([size, inPieces(text, size)]).toEqual([size, createSecretMask(secrets)!(text)])
    }
  })

  it('also a value of 60,000 characters, and a sign-in to a cloud account', () => {
    const long = Array.from({ length: 2_000 }, (_, i) => `part ${i} of a very long value`).join(' ')
    expect(inPieces(`before ${long} after`, 4_096, createSecretMask({ LONG: long }))).toBe('before [secret LONG] after')
    const signIn = [{ alg: 'RS256' }, { sub: 'org:a', organization_id: 'one', started_by: 'person' }].map(part => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.') + '.c2ln'
    for (const size of [1, 3, 20, 64]) expect(inPieces(`key ${signIn} eyJ.no`, size, maskCloudSignIns)).toBe('key [secret cloud sign-in] eyJ.no')
  })

  it('holds back only what could be the beginning of a value, and asks for the mask with each piece', () => {
    let mask = createSecretMask({ TOKEN: DEPLOY })
    const stream = new MaskedStream(() => mask)
    expect(stream.write('a line\nnw-7')).toBe('a line\n')
    expect(stream.write('zip')).toBe('nw-7zip')
    expect(stream.write('new-key-of-anna-1')).toBe('new-key-of-anna-1')
    mask = createSecretMask({ ANNA: 'new-key-of-anna-1' })
    expect(stream.write('new-key-of-anna-1 ')).toBe('[secret ANNA] ')
    mask = null
    expect(stream.write(DEPLOY)).toBe(DEPLOY)
    expect(stream.end()).toBe('')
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

describe("a secret of the workspace that somebody replaced (LST, #2305)", () => {
  it('stays hidden, whatever still has it, and the new one is hidden from its first use', () => {
    try {
      setExtraCommandEnv(() => ({ DEPLOY_TOKEN: 'deploy-new-222' }))
      expect(sessionSecretMask(undefined)!('deploy-old-111 deploy-new-222')).toBe('deploy-old-111 [secret DEPLOY_TOKEN]')
      noteReplacedSecrets([['DEPLOY_TOKEN', 'deploy-old-111'], ['GONE', 'gone-since-333'], ['EMPTY', '']])
      expect(sessionSecretMask(undefined)!('deploy-old-111 deploy-new-222 gone-since-333')).toBe('[secret DEPLOY_TOKEN] [secret DEPLOY_TOKEN] [secret GONE]')
      // the last one is deleted
      setExtraCommandEnv(null)
      expect(sessionSecretMask(undefined)!('deploy-old-111')).toBe('[secret DEPLOY_TOKEN]')
    } finally {
      forgetReplacedSecrets()
      setExtraCommandEnv(null)
    }
    expect(sessionSecretMask(undefined)).toBeNull()
  })
})

describe('the own secrets of people (CTL-8)', () => {
  it('are masked in everybody\'s chats: two values of one name, and one that came a moment ago', () => {
    const root = mkdtempSync(join(tmpdir(), 'own-secrets-'))
    const before = process.env[OWN_SECRETS_ROOT_ENV]
    const known = (...pairs: Array<[string, string]>) => writeFileSync(join(root, OWN_SECRETS_FILES.known), JSON.stringify(pairs))
    try {
      process.env[OWN_SECRETS_ROOT_ENV] = root
      expect([ownSecretMask(), sessionSecretMask(undefined)]).toEqual([null, null])
      known(['API_KEY', 'anna-key-111'], ['API_KEY', 'ben-key-2222'])
      expect(sessionSecretMask(undefined)!('anna-key-111 ben-key-2222 carl-key-33')).toBe('[secret API_KEY] [secret API_KEY] carl-key-33')
      known(['API_KEY', 'anna-key-111'], ['API_KEY', 'ben-key-2222'], ['OTHER', 'carl-key-33'])
      expect(sessionSecretMask({ PROJECT_KEY: 'project-key-22', [SECRET_ENV_NAMES_ENV]: 'PROJECT_KEY' })!('ben-key-2222 carl-key-33 project-key-22')).toBe('[secret API_KEY] [secret OTHER] [secret PROJECT_KEY]')
      delete process.env[OWN_SECRETS_ROOT_ENV]
      expect(sessionSecretMask(undefined)).toBeNull()
    } finally {
      if (before === undefined) delete process.env[OWN_SECRETS_ROOT_ENV]
      else process.env[OWN_SECRETS_ROOT_ENV] = before
      rmSync(root, { recursive: true, force: true })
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

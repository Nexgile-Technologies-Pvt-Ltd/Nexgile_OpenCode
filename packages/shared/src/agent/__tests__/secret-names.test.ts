/** Which variables of a person's own shell are secrets, by their names and their values, and what that hides (LST-3). */
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { secretNamesOf, secretsOf } from '../secret-names.ts'
import { createSecretMask, joinedEnv, namedSecrets, SECRET_ENV_NAMES_ENV, sessionSecretMask, shellSecretsNamed } from '../secret-output.ts'

const folder = mkdtempSync(join(tmpdir(), 'secret-names-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))
const VALUE = 'zq4Kx81mPwV7tL0c' // gitleaks:allow: a made-up value, not a secret (OPS-05)
const namesOf = (...names: string[]) => secretNamesOf(Object.fromEntries(names.map((name) => [name, VALUE])))

describe('the secrets of a shell', () => {
  it('knows them by their names', () => {
    const names = [
      'GITHUB_TOKEN', 'GH_TOKEN', 'NPM_TOKEN', 'NODE_AUTH_TOKEN', 'HF_TOKEN', 'CI_JOB_TOKEN', 'github_token', 'npm_config__authToken', 'OPENAI_API_KEY', 'OPENAI_APIKEY', 'STRIPE_KEY', 'APP_KEY',
      'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AZURE_CLIENT_SECRET', 'PGPASSWORD', 'DB_PASSWORD', 'DB_PASS', 'MYSQL_PWD', 'DB_PASSWORD_PROD', 'TOKEN_2', 'TF_VAR_db_password', 'SENTRY_DSN',
      'SIGNING_KEY', 'GPG_PASSPHRASE', 'DOCKER_CREDENTIALS', 'GITLAB_PAT', 'TOKEN', 'SECRET',
    ]
    expect(namesOf(...names)).toEqual(names)
  })

  it('leaves what only speaks of a secret, and what everybody may know', () => {
    expect(namesOf(
      'PATH', 'HOME', 'PWD', 'OLDPWD', 'LANG', 'MAX_TOKENS', 'TOKENIZERS_PARALLELISM', 'TOKEN_URL', 'TOKEN_TTL', 'SECRET_FILE', 'GITHUB_TOKEN_FILE', 'PASSWORD_STORE_DIR', 'PASSWORD_POLICY', 'AWS_KEY_ID',
      'GIT_ASKPASS', 'SSH_ASKPASS', 'SSH_AUTH_SOCK', 'KEYBOARD', 'MONKEY', 'AUTHOR', 'STRIPE_PUBLIC_KEY', 'CACHE_KEY', 'SORT_KEY', 'COMPASS', 'BYPASS', 'SECRETARY', 'KEY_COUNT',
    )).toEqual([])
  })

  it('leaves a value that other texts hold too: a folder, a number, a word, a short one', () => {
    const file = join(folder, 'credentials.json')
    writeFileSync(file, '{}')
    expect(secretNamesOf({ GOOGLE_APPLICATION_CREDENTIALS: file, MY_TOKEN: '1234567890', A_SECRET: 'undefined', B_SECRET: 'short', C_KEY: 'a few words of text 1', D_KEY: 'production-build', E_TOKEN: '', F_TOKEN: undefined })).toEqual([])
    // A path that leads nowhere may be a password that begins so
    expect(secretNamesOf({ A_PASSWORD: '/not+there/zq4Kx81m=' })).toEqual(['A_PASSWORD']) // gitleaks:allow: a made-up value, not a secret (OPS-05)
  })

  it('knows a value by itself, whatever its name', () => {
    expect(secretNamesOf({
      DATABASE_URL: 'postgres://app:zq4Kx81mPwV7@db.example.test:5432/shop', HTTPS_PROXY: 'http://me:zq4Kx81mPwV7@proxy.example.test:3128', MINE: `ghp_${'a1B2'.repeat(9)}`, AWS_ACCESS_KEY_ID: 'AKIAQ7Z3M1N8B5V2C6XK', // gitleaks:allow: a made-up value, not a secret (OPS-05)
      PEM: `-----BEGIN PRIVATE KEY-----\n${'MIIEvQIBADANBgkqhkiG9w0B'.repeat(3)}\n-----END PRIVATE KEY-----`, // gitleaks:allow: a made-up value, not a secret (OPS-05)
    })).toEqual(['DATABASE_URL', 'HTTPS_PROXY', 'MINE', 'AWS_ACCESS_KEY_ID', 'PEM'])
    expect(secretNamesOf({ DATABASE_URL: 'postgres://localhost:5432/shop', DEV_URL: 'postgres://user:password@localhost/shop', HTTPS_PROXY: 'http://proxy.example.test:3128', PAGE: 'https://example.test/a?b=c' })).toEqual([])
  })

  it('takes no time over long names and values', () => {
    const begun = performance.now()
    secretNamesOf({ [`${'a_'.repeat(500)}x`]: 'a'.repeat(260_000), [`TOKEN${'_a'.repeat(490)}_`]: '-'.repeat(260_000), A_TOKEN: 'a:b@'.repeat(60_000), B: 'https://a:'.repeat(26_000) })
    expect(performance.now() - begun).toBeLessThan(2_000)
  })

  it('hides them in what a command prints, and gives the command every one', () => {
    const env = shellSecretsNamed({ PATH: '/usr/bin', NPM_TOKEN: VALUE, EDITOR: 'vi' })
    expect(env).toEqual({ PATH: '/usr/bin', NPM_TOKEN: VALUE, EDITOR: 'vi', [SECRET_ENV_NAMES_ENV]: '~NPM_TOKEN' })
    expect(sessionSecretMask(env)!(`NPM_TOKEN=${VALUE}\nPATH=/usr/bin`)).toBe('NPM_TOKEN=[secret NPM_TOKEN]\nPATH=/usr/bin')
    expect(shellSecretsNamed({ PATH: '/usr/bin' })).toEqual({ PATH: '/usr/bin' })
    // The person's own editor shows it, as their own terminal does (CLI-3)
    expect(namedSecrets(env)).toEqual({ NPM_TOKEN: VALUE })
    expect(namedSecrets(env, true)).toEqual({})
    expect(sessionSecretMask(env, true)).toBeNull()
  })

  it('keeps what a project names beside what the shell names', () => {
    const env = joinedEnv(shellSecretsNamed({ NPM_TOKEN: VALUE, A: '1' }), { A: '2', DB: 'aB3$efgh1', [SECRET_ENV_NAMES_ENV]: 'DB' }, {})
    expect(env).toEqual({ NPM_TOKEN: VALUE, A: '2', DB: 'aB3$efgh1', [SECRET_ENV_NAMES_ENV]: '~NPM_TOKEN,DB' })
    expect(namedSecrets(env)).toEqual({ NPM_TOKEN: VALUE, DB: 'aB3$efgh1' })
    expect(namedSecrets(env, true)).toEqual({ DB: 'aB3$efgh1' })
    expect(joinedEnv({ A: '1' }, {})).toEqual({ A: '1' })
    expect(createSecretMask(secretsOf({ A: 'b' }))).toBeNull()
  })
})

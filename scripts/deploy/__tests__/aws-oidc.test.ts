/**
 * aws-oidc.ts against a fake GitHub OIDC endpoint and a fake STS: the token is asked for AWS's audience and sent
 * only to STS, the credentials go to $GITHUB_ENV and are masked, and nothing secret is printed in the clear.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AUDIENCE, main, withProfile } from '../aws-oidc.ts'

const work = mkdtempSync(join(tmpdir(), 'aws-oidc-'))
afterAll(() => rmSync(work, { recursive: true, force: true }))

const ROLE = 'arn:aws:iam::123456789012:role/nexgile-staging-deploy'
const TOKEN = 'eyJ.fake-oidc-token.sig'
const SECRET = 'fake-secret-access-key'
const SESSION = 'fake-session-token'

function fakes(options: { stsStatus?: number } = {}) {
  const seen: Array<{ path: string; audience?: string | null; authorization?: string | null; form?: Record<string, string> }> = []
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const url = new URL(request.url)
      if (url.pathname === '/oidc') {
        seen.push({ path: url.pathname, audience: url.searchParams.get('audience'), authorization: request.headers.get('authorization') })
        return Response.json({ value: TOKEN })
      }
      if (url.pathname === '/sts') {
        const form = Object.fromEntries(new URLSearchParams(await request.text()))
        seen.push({ path: url.pathname, form })
        if (options.stsStatus) {
          return new Response('<ErrorResponse><Error><Code>AccessDenied</Code><Message>Not authorized to perform sts:AssumeRoleWithWebIdentity</Message></Error></ErrorResponse>', { status: options.stsStatus })
        }
        return new Response(`<AssumeRoleWithWebIdentityResponse><AssumeRoleWithWebIdentityResult><Credentials><AccessKeyId>ASIAFAKE</AccessKeyId><SecretAccessKey>${SECRET}</SecretAccessKey><SessionToken>${SESSION}</SessionToken><Expiration>2026-12-10T05:00:00Z</Expiration></Credentials></AssumeRoleWithWebIdentityResult></AssumeRoleWithWebIdentityResponse>`)
      }
      return new Response('not found', { status: 404 })
    },
  })
  const base = `http://127.0.0.1:${server.port}`
  return { base, seen, stop: () => server.stop(true) }
}

describe('aws-oidc.ts', () => {
  test("asks GitHub for a token for AWS, exchanges it with STS, and puts the masked credentials in the job's environment", async () => {
    const fake = fakes()
    const githubEnv = join(work, 'github-env-ok')
    writeFileSync(githubEnv, '')
    const lines: string[] = []
    try {
      const code = await main(['--role', ROLE, '--region', 'us-east-2'], {
        ACTIONS_ID_TOKEN_REQUEST_URL: `${fake.base}/oidc?api-version=2.0`,
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-token',
        GITHUB_ENV: githubEnv,
        GITHUB_RUN_ID: '77',
        GITHUB_RUN_ATTEMPT: '2',
        NEXGILE_STS_URL: `${fake.base}/sts`,
      }, line => lines.push(line))
      expect(code).toBe(0)
    } finally {
      fake.stop()
    }
    expect(fake.seen[0]).toEqual({ path: '/oidc', audience: AUDIENCE, authorization: 'bearer request-token' })
    expect(fake.seen[1]!.form).toEqual({
      Action: 'AssumeRoleWithWebIdentity',
      Version: '2011-06-15',
      RoleArn: ROLE,
      RoleSessionName: 'cloud-deploy-77-2',
      WebIdentityToken: TOKEN,
      DurationSeconds: '3600',
    })
    expect(readFileSync(githubEnv, 'utf8')).toBe(`AWS_ACCESS_KEY_ID=ASIAFAKE\nAWS_SECRET_ACCESS_KEY=${SECRET}\nAWS_SESSION_TOKEN=${SESSION}\nAWS_REGION=us-east-2\nAWS_DEFAULT_REGION=us-east-2\n`)
    // Every secret value is masked before anything else is printed, and printed only in its mask command
    expect(lines.slice(0, 4)).toEqual([`::add-mask::${TOKEN}`, '::add-mask::ASIAFAKE', `::add-mask::${SECRET}`, `::add-mask::${SESSION}`])
    const clear = lines.filter(line => !line.startsWith('::add-mask::')).join('\n')
    for (const value of [TOKEN, SECRET, SESSION, 'request-token']) expect(clear).not.toContain(value)
    expect(clear).toBe(`Assumed ${ROLE} as cloud-deploy-77-2 in us-east-2, until 2026-12-10T05:00:00Z`)
  })

  test("a refused role names the role and STS's reason, and writes nothing", async () => {
    const fake = fakes({ stsStatus: 403 })
    const githubEnv = join(work, 'github-env-refused')
    writeFileSync(githubEnv, '')
    const errors: string[] = []
    const original = console.error
    console.error = (line: string) => errors.push(line)
    try {
      expect(await main(['--role', ROLE, '--region', 'us-east-2'], {
        ACTIONS_ID_TOKEN_REQUEST_URL: `${fake.base}/oidc`,
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-token',
        GITHUB_ENV: githubEnv,
        NEXGILE_STS_URL: `${fake.base}/sts`,
      }, () => {})).toBe(1)
    } finally {
      console.error = original
      fake.stop()
    }
    expect(errors.join('\n')).toContain(`STS refused ${ROLE} (403 AccessDenied: Not authorized to perform sts:AssumeRoleWithWebIdentity)`)
    expect(errors.join('\n')).not.toContain(TOKEN)
    expect(readFileSync(githubEnv, 'utf8')).toBe('')
  })

  test('refuses an unset role variable, a job without id-token, and bad values before asking anyone', async () => {
    const errors: string[] = []
    const original = console.error
    console.error = (line: string) => errors.push(line)
    const nothing = (() => { throw new Error('no request expected') }) as unknown as typeof fetch
    try {
      expect(await main(['--role', '', '--region', 'us-east-2'], {}, () => {}, nothing)).toBe(2)
      expect(await main(['--role', 'nexgile-deploy', '--region', 'us-east-2'], { GITHUB_ENV: join(work, 'x') }, () => {}, nothing)).toBe(1)
      expect(await main(['--role', ROLE, '--region', 'Ohio'], { GITHUB_ENV: join(work, 'x') }, () => {}, nothing)).toBe(1)
      expect(await main(['--role', ROLE, '--region', 'us-east-2'], { GITHUB_ENV: join(work, 'x') }, () => {}, nothing)).toBe(1)
    } finally {
      console.error = original
    }
    expect(errors).toEqual([
      'usage: bun scripts/deploy/aws-oidc.ts --role <role arn> --region <region> [--duration 3600] [--profile <name> --credentials-file <file>]',
      'error: --role "nexgile-deploy" is not an IAM role ARN (is the GitHub environment\'s deploy role variable set? #580 A)',
      'error: --region "Ohio" is not an AWS region',
      'error: no OIDC token request in this job: give it `permissions: id-token: write`',
    ])
  })

  test('--profile writes the role as a named profile (0600), so a job can hold two roles; only the file goes to $GITHUB_ENV', async () => {
    const fake = fakes()
    const githubEnv = join(work, 'github-env-profile')
    const credentials = join(work, 'credentials')
    writeFileSync(githubEnv, '')
    writeFileSync(credentials, '[other]\naws_access_key_id = KEEP\n[ops-state]\naws_access_key_id = OLD\n')
    const lines: string[] = []
    try {
      const code = await main(['--role', ROLE, '--region', 'us-east-2', '--profile', 'ops-state', '--credentials-file', credentials], {
        ACTIONS_ID_TOKEN_REQUEST_URL: `${fake.base}/oidc?api-version=2.0`,
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'request-token',
        GITHUB_ENV: githubEnv,
        NEXGILE_STS_URL: `${fake.base}/sts`,
      }, line => lines.push(line))
      expect(code).toBe(0)
    } finally {
      fake.stop()
    }
    expect(readFileSync(githubEnv, 'utf8')).toBe(`AWS_SHARED_CREDENTIALS_FILE=${credentials}\n`)
    expect(readFileSync(credentials, 'utf8')).toBe(`[other]\naws_access_key_id = KEEP\n[ops-state]\naws_access_key_id = ASIAFAKE\naws_secret_access_key = ${SECRET}\naws_session_token = ${SESSION}\nregion = us-east-2\n`)
    // Windows keeps no POSIX modes (a file reads 0o666 there), as in the cloud runner's tests
    if (process.platform !== 'win32') expect(statSync(credentials).mode & 0o777).toBe(0o600)
    const clear = lines.filter(line => !line.startsWith('::add-mask::')).join('\n')
    for (const value of [TOKEN, SECRET, SESSION]) expect(clear).not.toContain(value)
    expect(clear).toContain('as the profile ops-state')
  })

  test('--profile needs --credentials-file and a plain name', async () => {
    const errors: string[] = []
    const original = console.error
    console.error = (line: string) => errors.push(line)
    try {
      expect(await main(['--role', ROLE, '--region', 'us-east-2', '--profile', 'x'], { GITHUB_ENV: join(work, 'e') }, () => {})).toBe(1)
      expect(await main(['--role', ROLE, '--region', 'us-east-2', '--profile', 'a b]', '--credentials-file', join(work, 'c')], { GITHUB_ENV: join(work, 'e') }, () => {})).toBe(1)
    } finally {
      console.error = original
    }
    expect(errors.join('\n')).toContain('--profile and --credentials-file go together')
    expect(errors.join('\n')).toContain('--profile is letters, digits')
    expect(withProfile('', 'p', { accessKeyId: 'A', secretAccessKey: 'S', sessionToken: 'T', expiration: '' }, 'us-east-2')).toBe('[p]\naws_access_key_id = A\naws_secret_access_key = S\naws_session_token = T\nregion = us-east-2\n')
  })
})

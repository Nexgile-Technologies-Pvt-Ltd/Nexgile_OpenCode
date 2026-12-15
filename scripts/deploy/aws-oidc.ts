#!/usr/bin/env bun
/**
 * AWS credentials of an environment's deploy role for the rest of a GitHub Actions job, through GitHub OIDC
 * (OPS-03; the roles are OPS-02's). It does what a third-party credentials action would, without one getting the
 * job's token:
 *
 *   bun scripts/deploy/aws-oidc.ts --role <role arn> --region <region> [--duration 3600]
 *       [--profile <name> --credentials-file <file>]
 *
 * 1. Asks GitHub for the job's OIDC token with the audience `sts.amazonaws.com` (the job needs
 *    `permissions: id-token: write`).
 * 2. Exchanges it with STS AssumeRoleWithWebIdentity, a call that is not signed: the token is the proof. The role's
 *    trust policy decides which repository, branch and environment may assume it.
 * 3. Masks the three values in the log and appends AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_SESSION_TOKEN,
 *    AWS_REGION and AWS_DEFAULT_REGION to $GITHUB_ENV, so the AWS CLI, kubectl's token and the S3 client of
 *    web-publish.ts use them.
 *    With `--profile`, a job that needs two roles at once (OPS-03's drift check: the environment's read-only role for
 *    the provider, ops' state reader for the backend) gets each as a named profile instead: the keys go to a
 *    `[<name>]` section of the credentials file (0600, a section of the same name replaced), and only
 *    AWS_SHARED_CREDENTIALS_FILE goes to $GITHUB_ENV.
 *
 * Nothing secret is printed: the token and the keys only go to the mask commands and to $GITHUB_ENV. Exit 0 when the
 * credentials are in place, 1 otherwise, 2 for usage.
 */
import { appendFileSync, chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'

export const AUDIENCE = 'sts.amazonaws.com'
const ROLE_ARN = /^arn:aws[a-z-]*:iam::\d{12}:role\/[\w+=,.@\/-]+$/
const REGION = /^[a-z]{2}(-[a-z]+)+-\d$/

export interface Credentials {
  accessKeyId: string
  secretAccessKey: string
  sessionToken: string
  expiration: string
}

export interface OidcEnv {
  ACTIONS_ID_TOKEN_REQUEST_URL?: string
  ACTIONS_ID_TOKEN_REQUEST_TOKEN?: string
  GITHUB_ENV?: string
  GITHUB_RUN_ID?: string
  GITHUB_RUN_ATTEMPT?: string
  /** Tests only: where STS is asked instead of https://sts.<region>.amazonaws.com/. */
  NEXGILE_STS_URL?: string
}

/** The job's OIDC token for AWS. */
export async function githubOidcToken(env: OidcEnv, fetchImpl: typeof fetch = fetch): Promise<string> {
  if (!env.ACTIONS_ID_TOKEN_REQUEST_URL || !env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) throw new Error('no OIDC token request in this job: give it `permissions: id-token: write`')
  const url = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL)
  url.searchParams.set('audience', AUDIENCE)
  const response = await fetchImpl(url, { headers: { authorization: `bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}`, accept: 'application/json' } })
  if (!response.ok) throw new Error(`GitHub's OIDC token request answered ${response.status}`)
  const body = (await response.json()) as { value?: unknown }
  if (typeof body.value !== 'string' || !body.value) throw new Error("GitHub's OIDC token request answered no token")
  return body.value
}

const field = (xml: string, name: string): string | undefined => new RegExp(`<${name}>([^<]+)</${name}>`).exec(xml)?.[1]

/** STS AssumeRoleWithWebIdentity (unsigned; the web identity token is the proof). */
export async function assumeRole(options: { role: string; region: string; token: string; sessionName: string; durationSeconds: number; stsUrl?: string }, fetchImpl: typeof fetch = fetch): Promise<Credentials> {
  const body = new URLSearchParams({
    Action: 'AssumeRoleWithWebIdentity',
    Version: '2011-06-15',
    RoleArn: options.role,
    RoleSessionName: options.sessionName,
    WebIdentityToken: options.token,
    DurationSeconds: String(options.durationSeconds),
  })
  const response = await fetchImpl(options.stsUrl ?? `https://sts.${options.region}.amazonaws.com/`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8', accept: 'application/xml' },
    body,
  })
  const xml = await response.text()
  if (!response.ok) {
    const code = field(xml, 'Code') ?? 'no code'
    const message = field(xml, 'Message') ?? ''
    throw new Error(`STS refused ${options.role} (${response.status} ${code}${message ? `: ${message}` : ''}): check the role's trust policy for this repository, branch and environment`)
  }
  const accessKeyId = field(xml, 'AccessKeyId')
  const secretAccessKey = field(xml, 'SecretAccessKey')
  const sessionToken = field(xml, 'SessionToken')
  const expiration = field(xml, 'Expiration')
  if (!accessKeyId || !secretAccessKey || !sessionToken || !expiration) throw new Error('STS answered without credentials')
  return { accessKeyId, secretAccessKey, sessionToken, expiration }
}

/** The lines for the job log (masks) and for $GITHUB_ENV. */
export function jobLines(credentials: Credentials, region: string): { masks: string[]; env: string[] } {
  return {
    masks: [credentials.accessKeyId, credentials.secretAccessKey, credentials.sessionToken].map(value => `::add-mask::${value}`),
    env: [
      `AWS_ACCESS_KEY_ID=${credentials.accessKeyId}`,
      `AWS_SECRET_ACCESS_KEY=${credentials.secretAccessKey}`,
      `AWS_SESSION_TOKEN=${credentials.sessionToken}`,
      `AWS_REGION=${region}`,
      `AWS_DEFAULT_REGION=${region}`,
    ],
  }
}

const PROFILE = /^[A-Za-z0-9_-]{1,64}$/

/** The credentials file with `[profile]` set to these credentials (any earlier section of that name replaced). */
export function withProfile(existing: string, profile: string, credentials: Credentials, region: string): string {
  const kept: string[] = []
  let skipping = false
  for (const line of existing.split('\n')) {
    const header = /^\s*\[([^\]]+)\]\s*$/.exec(line)
    if (header) skipping = header[1]!.trim() === profile
    if (!skipping && line.trim() !== '') kept.push(line)
  }
  const section = [`[${profile}]`, `aws_access_key_id = ${credentials.accessKeyId}`, `aws_secret_access_key = ${credentials.secretAccessKey}`, `aws_session_token = ${credentials.sessionToken}`, `region = ${region}`]
  return `${[...kept, ...section].join('\n')}\n`
}

export async function main(argv: string[], env: OidcEnv = process.env as OidcEnv, out: (line: string) => void = console.log, fetchImpl: typeof fetch = fetch): Promise<number> {
  const flags: Record<string, string> = {}
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]!
    const value = argv[i + 1]
    if (!flag.startsWith('--') || value === undefined) {
      console.error(`error: ${flag} needs a value`)
      return 2
    }
    flags[flag.slice(2)] = value
  }
  const role = flags.role ?? ''
  const region = flags.region ?? ''
  const duration = Number(flags.duration ?? '3600')
  if (!role || !region) {
    console.error('usage: bun scripts/deploy/aws-oidc.ts --role <role arn> --region <region> [--duration 3600] [--profile <name> --credentials-file <file>]')
    return 2
  }
  const profile = flags.profile
  const credentialsFile = flags['credentials-file']
  try {
    if (!ROLE_ARN.test(role)) throw new Error(`--role ${JSON.stringify(role)} is not an IAM role ARN (is the GitHub environment's deploy role variable set? #580 A)`)
    if (!REGION.test(region)) throw new Error(`--region ${JSON.stringify(region)} is not an AWS region`)
    if (!Number.isInteger(duration) || duration < 900 || duration > 43_200) throw new Error('--duration is seconds, from 900 to 43200')
    if ((profile === undefined) !== (credentialsFile === undefined)) throw new Error('--profile and --credentials-file go together')
    if (profile !== undefined && !PROFILE.test(profile)) throw new Error('--profile is letters, digits, _ and - (at most 64)')
    if (!env.GITHUB_ENV) throw new Error('GITHUB_ENV is not set: run this in a GitHub Actions job')
    const token = await githubOidcToken(env, fetchImpl)
    out(`::add-mask::${token}`)
    const sessionName = `cloud-deploy-${env.GITHUB_RUN_ID ?? 'local'}-${env.GITHUB_RUN_ATTEMPT ?? '1'}`.slice(0, 64)
    const credentials = await assumeRole({ role, region, token, sessionName, durationSeconds: duration, stsUrl: env.NEXGILE_STS_URL }, fetchImpl)
    const lines = jobLines(credentials, region)
    for (const mask of lines.masks) out(mask)
    if (profile !== undefined && credentialsFile !== undefined) {
      const existing = existsSync(credentialsFile) ? readFileSync(credentialsFile, 'utf8') : ''
      writeFileSync(credentialsFile, withProfile(existing, profile, credentials, region), { mode: 0o600 })
      chmodSync(credentialsFile, 0o600)
      appendFileSync(env.GITHUB_ENV, `AWS_SHARED_CREDENTIALS_FILE=${credentialsFile}\n`)
      out(`Assumed ${role} as ${sessionName} in ${region}, until ${credentials.expiration}, as the profile ${profile}`)
      return 0
    }
    appendFileSync(env.GITHUB_ENV, `${lines.env.join('\n')}\n`)
    out(`Assumed ${role} as ${sessionName} in ${region}, until ${credentials.expiration}`)
    return 0
  } catch (error) {
    console.error(`error: ${(error as Error).message}`)
    return 1
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))

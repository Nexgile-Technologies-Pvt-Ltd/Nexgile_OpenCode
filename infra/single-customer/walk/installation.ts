/** An installation on the machine of the walk: what the company writes into its folder, and the commands that the guide names (docs/cloud/single-customer.md#on-one-machine). */
import { execFileSync } from 'node:child_process'
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DEV_OIDC_CLIENT_ID, DEV_OIDC_CLIENT_SECRET, MAIL_LOGIN } from './logins.ts'
import { certificateFor } from '../../dev/authority.ts'
import { type ClosedNetwork, FOLDER } from './network.ts'
import { COMPANY, COMPANY_NET, KEY_ARN, PREVIEWS, PROXY_PORT, SITE, WEBHOOK_SECRET } from './names.ts'

const ROOT = resolve(import.meta.dirname, '../../..')

/** The images of a version, as the machine knows them: no registry is there, so none has a digest. */
export interface VersionImages { platform: string; machine: string; runner: string; database: string; storage: string }

export interface Version { name: string; images: VersionImages; /** The web app that was built for installations: the folder with `dist` and `dist-frames`. */ web: string }

export class Installation {
  constructor(readonly net: ClosedNetwork) {}

  private at = (name: string) => join(this.net.installation, name)

  /** A version, as somebody unpacks it into the folder. */
  unpack(version: Version): void {
    const { platform, machine, runner, database, storage } = version.images
    execFileSync('bun', ['infra/single-customer/pack.ts', '--to', this.net.installation, '--version', version.name, '--web', version.web, '--platform', platform, '--machine', machine, '--runner', runner, '--database', database, '--storage', storage], { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'] })
  }

  /** What a company writes: its names, its services, its certificate. */
  fillIn(o: { isOnlyProxy?: boolean; more?: Record<string, string> } = {}): void {
    const proxy = `http://${COMPANY.proxy}:${PROXY_PORT}`
    const group = this.net.on(['stat', '-c', '%g', '/var/run/docker.sock']).out
    writeFileSync(this.at('.env'), lines({ COWORK_HOST: SITE.app, FRAMES_HOST: SITE.frames, FILES_HOST: SITE.storage, PREVIEWS_HOST: PREVIEWS, DOCKER_GROUP: group, ...(o.isOnlyProxy ? { COWORK_PROXY: proxy } : {}) }))
    const github = JSON.parse(readFileSync(join(this.net.state, 'github.json'), 'utf8')) as Record<'id' | 'slug' | 'clientId' | 'clientSecret' | 'privateKey', string>
    writeFileSync(this.at('platform.env'), lines({
      NEXGILE_CLOUD: 'aws', AWS_REGION: 'eu-central-1', PLATFORM_KMS_KEY_ID: KEY_ARN, PLATFORM_KMS_ENDPOINT: `https://${COMPANY.keys}`, AWS_ACCESS_KEY_ID: 'made-up', AWS_SECRET_ACCESS_KEY: 'made-up',
      PLATFORM_OIDC_ISSUER: `https://${COMPANY.login}`, PLATFORM_OIDC_CLIENT_ID: DEV_OIDC_CLIENT_ID, PLATFORM_OIDC_CLIENT_SECRET: DEV_OIDC_CLIENT_SECRET, PLATFORM_EMAIL_SIGNIN: '0',
      PLATFORM_SMTP_URL: `smtps://${MAIL_LOGIN.user}:${MAIL_LOGIN.password}@${COMPANY.mail}:465`, PLATFORM_EMAIL_FROM: 'Cowork <cowork@acme.test>',
      GITHUB_WEB_URL: `https://${COMPANY.github}`, GITHUB_API_URL: `https://${COMPANY.github}/api/v3`, GITHUB_APP_ID: github.id, GITHUB_APP_SLUG: github.slug, GITHUB_APP_CLIENT_ID: github.clientId, GITHUB_APP_CLIENT_SECRET: github.clientSecret,
      GITHUB_APP_PRIVATE_KEY: github.privateKey.trim().replaceAll('\n', '\\n'), GITHUB_APP_WEBHOOK_SECRET: WEBHOOK_SECRET,
      PLATFORM_ALLOW_PRIVATE_GIT_HOSTS: COMPANY_NET, PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: COMPANY_NET, PLATFORM_MAX_RUNNING_RUNNERS: '4',
      ...(o.isOnlyProxy ? { PLATFORM_PROXY_RESOLVES: '1', PLATFORM_EMAIL_PROVIDER: 'none', PLATFORM_SMTP_URL: '', PLATFORM_EMAIL_FROM: '' } : {}), ...o.more,
    }))
    mkdirSync(this.at('secrets'), { recursive: true })
    const { cert, key } = certificateFor({ certificate: this.net.authority, key: readFileSync(join(this.net.state, 'authority.key'), 'utf8') }, [SITE.app, SITE.frames, SITE.storage, `*.${PREVIEWS}`])
    writeFileSync(this.at('secrets/site.pem'), cert)
    writeFileSync(this.at('secrets/site.key'), key)
    copyFileSync(join(this.net.state, 'authority.pem'), this.at('secrets/company.pem'))
    // the program for workspaces has a user of its own, which the folder on the machine belongs to
    this.net.on(['install', '-d', '-o', '10001', '-g', '10001', '-m', '700', '/var/lib/nexgile-machine'])
    mkdirSync(this.at('machine'), { recursive: true })
    copyFileSync(join(this.net.state, 'authority.pem'), this.at('machine/company.pem'))
    writeFileSync(this.at('machine/settings.json'), JSON.stringify({
      server: `https://${SITE.app}`, name: 'machine-1', updates: { automatic: false }, certificates: '/etc/nexgile-machine/company.pem', network: { reach: [COMPANY_NET] },
      ...(o.isOnlyProxy ? { proxy } : {}),
    }, null, 2))
  }

  /** From the pairing on this machine runs workspaces, each time that the installation starts. */
  startMachine(): void {
    appendFileSync(this.at('.env'), 'COMPOSE_PROFILES=machine\n')
    this.net.compose(['up', '-d', '--wait', 'machine'], { quiet: true })
  }

  prepare = () => this.net.compose(['run', '--rm', 'prepare'], { quiet: true })
  up = (...more: string[]) => this.net.compose(['up', '-d', '--wait', '--wait-timeout', '240', ...more])
  /** To another version that is unpacked there, forwards or back. */
  update = (name: string, o: { quiet?: boolean } = {}) => this.net.on(['sh', 'update.sh', name], { ...o, cwd: FOLDER })
  /** A command of the operator, in a copy of the platform. */
  admin = (...words: string[]) => this.net.compose(['exec', '-T', 'platform-1', 'bun', 'src/admin/cli.ts', ...words])
  /** What somebody does by hand with one of the services for that, such as a restore. */
  byHand = (...words: string[]) => this.net.compose(['--progress', 'quiet', 'run', '--rm', ...words], { quiet: true })
  /** The time of the database, as `restore` takes it. */
  now = () => this.sql("select to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS')")
  sql = (text: string) => this.net.compose(['exec', '-T', 'db', 'psql', '-U', 'cowork', '-d', 'nexgile', '-X', '-A', '-t', '-c', text]).out
}

const lines = (all: Record<string, string>) => `${Object.entries(all).map(([name, value]) => `${name}=${/[\s#"'$\\]/.test(value) ? `'${value}'` : value}`).join('\n')}\n`

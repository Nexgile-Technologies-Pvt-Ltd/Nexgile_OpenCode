/**
 * What the walk runs (apps/web/e2e/walks/installation): the images of this checkout, and the web app that is built once for all installations.
 *
 *   bun infra/single-customer/walk/images.ts [--only web,platform,machine,runner,next]
 *
 * The web app goes to infra/.data/single-customer/web. Behind a proxy with a certificate of its own, name that one in `RUNNER_BUILD_CA_FILE`, as for the image of a workspace.
 */
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import versions from '../../../apps/platform-api/src/modules/installation/versions.json' with { type: 'json' }
import { otherImages } from '../pack.ts'

const ROOT = resolve(import.meta.dirname, '../../..')
export const WEB = join(ROOT, 'infra/.data/single-customer/web')
export const IMAGES = { platform: 'nexgile/platform-api:walk', machine: 'nexgile/machine:walk', runner: process.env.RUNNER_IMAGE || 'nexgile/cloud-runner:dev', database: 'cowork-walk/database:1', storage: 'cowork-walk/storage:1' }

/** The images say that they are the newest version that has a name, so that the settings of the installation show one. */
export const VERSION = versions.versions.at(-1)!

/** The version after this one, as far as an update can tell: other images, and one migration more. */
export const NEXT = { ...IMAGES, platform: 'nexgile/platform-api:walk-next', machine: 'nexgile/machine:walk-next' }
/** A version whose platform ends as soon as it starts. */
export const BROKEN = { ...NEXT, platform: 'nexgile/platform-api:walk-broken' }
/** What the migration of the next version makes. */
export const NEXT_TABLE = 'walk_next_version'

function run(command: string, args: string[], env: Record<string, string> = {}): void {
  const done = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env } })
  if (done.status !== 0) throw new Error(`${command} ${args[0]}: ${done.status}`)
}

function build(dockerfile: string, image: string): void {
  const proxies = ['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy'].filter((name) => process.env[name]).flatMap((name) => ['--build-arg', name])
  const ca = process.env.RUNNER_BUILD_CA_FILE
  run('docker', ['build', '-f', dockerfile, '-t', image, '--build-arg', `GIT_SHA=${VERSION.commit}`, ...proxies, ...(/\/\/(?:127\.|localhost)/.test(process.env.HTTPS_PROXY ?? '') ? ['--network', 'host'] : []), ...(ca ? ['--secret', `id=extra_ca,src=${ca}`] : []), '.'])
}

function buildNext(): void {
  const from = (image: string, next: string, more = '') => {
    const done = spawnSync('docker', ['build', '-t', next, '-'], { input: `FROM ${image}\nLABEL cowork.walk=next\n${more}`, stdio: ['pipe', 'inherit', 'inherit'] })
    if (done.status !== 0) throw new Error(`docker build ${next}: ${done.status}`)
  }
  const sql = `create table ${NEXT_TABLE} (id int primary key); insert into ${NEXT_TABLE} values (1);`
  from(IMAGES.platform, NEXT.platform, `USER root\nRUN cd /app/packages/db/migrations && last=$(ls | grep -E '^[0-9]{4}_' | tail -n 1) && echo '${sql}' > "$(printf %04d "$(expr "\${last%%_*}" + 1)")_${NEXT_TABLE}.sql"\nUSER bun\n`)
  from(IMAGES.machine, NEXT.machine)
  from(NEXT.platform, BROKEN.platform, 'CMD ["false"]\n')
}

/** The web app with the names of infra/deploy/web-env/installation.json, in a folder of its own. */
function buildWeb(): void {
  const said = spawnSync('bun', ['scripts/deploy/web-env.ts', 'installation', '--release', spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim()], { cwd: ROOT, encoding: 'utf8' })
  if (said.status !== 0) throw new Error(said.stderr)
  const env = Object.fromEntries(said.stdout.split('\n').filter((line) => /^NEXGILE_/.test(line)).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
  run('bun', ['run', 'web:build'], env)
  rmSync(WEB, { recursive: true, force: true })
  mkdirSync(WEB, { recursive: true })
  for (const folder of ['dist', 'dist-frames']) cpSync(join(ROOT, 'apps/web', folder), join(WEB, folder), { recursive: true })
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { only: { type: 'string', default: 'web,platform,machine,runner,next' } } })
  const only = values.only!.split(',')
  if (only.includes('web')) buildWeb()
  if (only.includes('platform')) build('infra/Dockerfile.api', IMAGES.platform)
  if (only.includes('machine')) build('infra/Dockerfile.machine', IMAGES.machine)
  if (only.includes('runner')) run('bun', ['run', 'runner:image'], { RUNNER_IMAGE: IMAGES.runner })
  if (only.includes('next')) buildNext()
  // without a registry an image has no digest, only a name
  for (const name of ['database', 'storage'] as const) {
    const image = otherImages()[name]
    if (spawnSync('docker', ['image', 'inspect', image]).status !== 0) run('docker', ['pull', image])
    run('docker', ['tag', image, IMAGES[name]])
  }
}

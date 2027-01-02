/**
 * Packs what an installation on one machine is made of, beside its images (CTL-10, docs/cloud/single-customer.md#on-one-machine):
 *
 *   bun scripts/deploy/web-env.ts installation --release <git sha> --env-file /tmp/web.env     (once for a version: the web app that `names.ts` can place)
 *   bun infra/single-customer/pack.ts --to <folder> --version 2027.1.0 --platform <image> --machine <image> --runner <image> [--web apps/web]
 *
 * | In the folder | Whose |
 * | --- | --- |
 * | `versions/2027.1.0/` | the version's own: its `compose.yaml`, its program and its web app. The version before stays beside it |
 * | `compose.yaml` | the one of the version that runs: `update.sh` puts another one in its place, and only the first version brings it itself |
 * | `update.sh`, `database/`, `*.example` | every version's: the next one writes its own words into the same files, because the database goes on with them |
 * | `.env`, `platform.env`, `machine/`, `secrets/` | the installation's: nothing here ever writes them |
 *
 * A version is unpacked beside the one that runs, which notices nothing of it until somebody says `sh update.sh <version>`.
 *
 * The images stand in compose.yaml by their digest, so that an installation runs what was tested, whatever a registry says later. `--database` and `--storage` name the same images in another
 * registry, such as the company's own, or on a machine without any.
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { BUILT, isSite } from './names.ts'

const HERE = import.meta.dirname
const ROOT = resolve(HERE, '..', '..')
const VERSION = /^[0-9A-Za-z][0-9A-Za-z._-]{0,40}$/

export interface Images { platform: string; machine: string; /** The workspaces'. */ runner: string; database: string; storage: string }

/** The two images that the local stack and the tests use as well, as they stand there. */
export function otherImages(compose = readFileSync(join(ROOT, 'infra/compose.yaml'), 'utf8')): Pick<Images, 'database' | 'storage'> {
  const one = (name: string) => new RegExp(`image: (${name}:\\S+@sha256:[0-9a-f]{64})`).exec(compose)?.[1] ?? (() => { throw new Error(`infra/compose.yaml names no ${name} with a digest`) })()
  return { database: one('pgvector/pgvector'), storage: one('chrislusf/seaweedfs') }
}

/** The version that a folder runs, by its compose.yaml; null: nothing is in it yet. */
export function versionIn(folder: string): string | null {
  const file = join(folder, 'compose.yaml')
  if (!existsSync(file)) return null
  const version = /^x-version: "([^"]+)"$/m.exec(readFileSync(file, 'utf8'))?.[1]
  if (!version) throw new Error(`${folder} holds something else than an installation`)
  return version
}

export function composeFor(version: string, images: Images, text = readFileSync(join(HERE, 'compose.yaml'), 'utf8')): string {
  const filled = Object.entries({ version, ...images }).reduce((so, [name, value]) => so.replaceAll(`@${name}@`, value), text)
  const left = /@[a-z]+@/.exec(filled)
  if (left) throw new Error(`compose.yaml: nothing stands for ${left[0]}`)
  return filled
}

export async function pack(o: { to: string; web: string; version: string; commit: string; images: Images }): Promise<void> {
  const [app, frames] = [join(o.web, 'dist'), join(o.web, 'dist-frames')]
  for (const folder of [app, frames]) if (!existsSync(join(folder, '_headers.json'))) throw new Error(`${folder} is missing: build the web app for installations first (docs/cloud/single-customer.md#the-web-app)`)
  if (!readFileSync(join(app, '_headers.json'), 'utf8').includes(BUILT.frames)) throw new Error(`${app} was built for one environment: an installation needs the build with the names of infra/deploy/web-env/installation.json`)
  if (!VERSION.test(o.version)) throw new Error(`${o.version} is not the name of a version, such as 2027.1.0`)
  const compose = composeFor(o.version, o.images)
  const before = versionIn(o.to)

  const own = join(o.to, 'versions', o.version)
  rmSync(own, { recursive: true, force: true })
  mkdirSync(own, { recursive: true })
  cpSync(app, join(own, 'web/app'), { recursive: true, filter: isSite })
  cpSync(frames, join(own, 'web/frames'), { recursive: true, filter: isSite })
  const built = await Bun.build({ entrypoints: [join(HERE, 'program.ts')], target: 'bun', minify: false })
  if (!built.success || built.outputs.length !== 1) throw new Error(`the program was not built: ${built.logs.join('\n').slice(0, 1_000)}`)
  writeFileSync(join(own, 'installation.js'), await built.outputs[0]!.text())
  writeFileSync(join(own, 'compose.yaml'), compose)
  writeFileSync(join(own, 'COMMIT'), `${o.commit}\n`)

  // the database reads these while it runs, so the files stay the same ones and only their words change
  mkdirSync(join(o.to, 'database'), { recursive: true })
  for (const name of readdirSync(join(HERE, 'database'))) copyFileSync(join(HERE, 'database', name), join(o.to, 'database', name))
  copyFileSync(join(ROOT, 'infra/db/bootstrap-roles.sql'), join(o.to, 'database/bootstrap-roles.sql'))
  copyFileSync(join(HERE, 'dotenv.example'), join(o.to, '.env.example'))
  copyFileSync(join(HERE, 'platform.env.example'), join(o.to, 'platform.env.example'))
  copyFileSync(join(HERE, 'update.sh'), join(o.to, 'update.sh'))
  if (before === null || before === o.version) writeFileSync(join(o.to, 'compose.yaml'), compose)
  // the one before is the way back; older ones are on the disk for nothing
  if (before !== o.version) for (const name of readdirSync(join(o.to, 'versions'))) if (name !== o.version && name !== before) rmSync(join(o.to, 'versions', name), { recursive: true, force: true })
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { to: { type: 'string' }, web: { type: 'string', default: join(ROOT, 'apps/web') }, version: { type: 'string' }, commit: { type: 'string', default: '' }, platform: { type: 'string' }, machine: { type: 'string' }, runner: { type: 'string' }, database: { type: 'string' }, storage: { type: 'string' } } })
  try {
    const { to, web, version, commit, platform, machine, runner } = values
    const others = otherImages()
    if (!to || !version || !platform || !machine || !runner) throw new Error('--to <folder> --version <name> --platform <image> --machine <image> --runner <image> [--web <folder>] [--commit <git sha>]')
    await pack({ to: resolve(to), web: resolve(web!), version, commit: commit || Bun.spawnSync(['git', 'rev-parse', 'HEAD'], { cwd: ROOT }).stdout.toString().trim(), images: { platform, machine, runner, database: values.database ?? others.database, storage: values.storage ?? others.storage } })
    const runs = versionIn(resolve(to))
    console.log(`Version ${version} is in ${to}.${runs === version ? '' : ` Version ${runs} goes on until somebody says: sh update.sh ${version}`}`)
  } catch (err) {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  }
}

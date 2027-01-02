/**
 * The web app of an installation (CTL-10, docs/cloud/single-customer.md#the-web-app). Vite writes the addresses of an environment into the files that it builds. Nobody
 * builds the web app for each customer: it is built once, with the names of `infra/deploy/web-env/installation.json`, which nobody has, and here the real
 * ones are put in their place.
 *
 *   bun infra/single-customer/names.ts --from apps/web --to <folder> --app cowork.acme.test --frames cowork.acme-frames.test --storage files.acme.test [--previews acme-previews.test]
 *
 * writes the folder for a bucket of files (`app/`, `frames/`); the front door of one machine (front.ts) does the same when it starts.
 */
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { siteOf } from '../../apps/platform-api/src/modules/previews/site.ts'

export interface SiteNames {
  app: string
  frames: string
  storage: string
  /** The previews of apps have their names below it (docs/cloud/previews.md). Null: this installation has none. */
  previews: string | null
}

/** The names that the build has (`infra/deploy/web-env/installation.json`). They lead nowhere (RFC 2606). */
export const BUILT = { app: 'app.installation.invalid', frames: 'frames.installation-frames.invalid', storage: 'storage.installation.invalid', previews: 'previews.installation-previews.invalid' } as const satisfies SiteNames

const TEXT = /\.(?:html|js|mjs|css|json|webmanifest|txt|svg|xml)$/
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/

/** What is wrong with the names, in words; empty: nothing. */
export function problemsWith(names: SiteNames): string[] {
  const given = Object.entries(names).filter((one): one is [keyof SiteNames, string] => one[1] !== null)
  const problems = given.filter(([, name]) => !HOST.test(name) || name.length > 253).map(([what, name]) => `${what}: "${name.slice(0, 80)}" is not the name of a host, such as cowork.acme.test`)
  if (new Set(given.map(([, name]) => name)).size < given.length) problems.push(`the app, the frames${names.previews === null ? '' : ', the previews'} and the files need a name each`)
  // the frames draw what an agent or a document brings: on a site of the app's they would be nearer to it than they may be
  if (names.frames.endsWith(`.${names.app}`) || names.app.endsWith(`.${names.frames}`)) problems.push('the name of the frames must not stand below the one of the app, nor above it')
  // and there runs the code of whoever wrote the app
  if (names.previews !== null && [names.app, names.frames, names.storage].some((other) => siteOf(names.previews!) === siteOf(other))) problems.push('the previews need a domain that is registered for nothing else, not one below the domain of the app, the frames or the files')
  return problems
}

export const placed = (text: string, names: SiteNames): string =>
  (Object.keys(BUILT) as (keyof SiteNames)[]).reduce((so, what) => so.replaceAll(BUILT[what], names[what] ?? BUILT[what]), text)

/** What belongs to the site. The maps and the report of the build are for us, as in our own deploys (scripts/deploy/web-publish.ts). */
export const isSite = (path: string): boolean => !/\.map$|[\\/]bundle-report\.json$|[\\/]\.vite(?:[\\/]|$)/.test(path)

const filesOf = (folder: string): string[] => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name)).filter(isSite)

/** A file of a built site with the real names in their places; null when none stands in it. */
export function placedText(file: string, names: SiteNames): string | null {
  if (!TEXT.test(file)) return null
  const text = readFileSync(file, 'utf8')
  const real = placed(text, names)
  return real === text ? null : real
}

/** The files of a built site in which a name stands, with the real one in its place, by their path. */
export function placedTexts(folder: string, names: SiteNames): Map<string, string> {
  const texts = new Map<string, string>()
  for (const file of filesOf(resolve(folder))) {
    const real = placedText(file, names)
    if (real !== null) texts.set(file, real)
  }
  return texts
}

/** Writes the site for these names. `from` has the web app's `dist` and `dist-frames`, or `app` and `frames`. */
export function placeSite(from: string, to: string, names: SiteNames): { files: number; changed: number } {
  const problems = problemsWith(names)
  if (problems.length > 0) throw new Error(problems.join('\n'))
  let [files, changed] = [0, 0]
  for (const [built, folder] of [['dist', 'app'], ['dist-frames', 'frames']] as const) {
    const source = [join(from, built), join(from, folder)].find((one) => existsSync(join(one, '_headers.json')))
    if (!source) throw new Error(`${from} has no ${built}: build the web app first (docs/cloud/single-customer.md#the-web-app)`)
    cpSync(source, join(to, folder), { recursive: true, filter: isSite })
    for (const [file, text] of placedTexts(source, names)) {
      writeFileSync(join(to, folder, relative(resolve(source), file)), text)
      changed++
    }
    files += filesOf(source).length
  }
  return { files, changed }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { from: { type: 'string', default: 'apps/web' }, to: { type: 'string' }, app: { type: 'string' }, frames: { type: 'string' }, storage: { type: 'string' }, previews: { type: 'string' } } })
  const { from, to, app = '', frames = '', storage = '', previews = null } = values
  try {
    if (!to) throw new Error('--to <folder>: where the files go')
    const { files, changed } = placeSite(from!, to, { app, frames, storage, previews })
    console.log(`${files} files in ${to}, the names of this installation in ${changed} of them.`)
  } catch (err) {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  }
}

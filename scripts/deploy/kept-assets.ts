/**
 * Takes the code of the releases before along into a build folder, for a host whose files are replaced together at each deploy (the Workers of
 * infra/cloudflare, docs/cloud/fly.md "The edge"). A page loads much of its code only when somebody needs it, also what it takes to send a form: whoever had
 * it open since before the deploy could neither go to another page nor save. `web-publish.ts` keeps the files of the last releases in a bucket; here each
 * build brings them.
 *
 *   bun scripts/deploy/cloudflare-assets.ts keep --dist dist/web-staging --live https://app.staging.example.com
 *
 * The host itself says what it has: `_releases.json` names the files under `/assets/` that each release came with, the newest first. Their names hold a sum of what
 * is in them, so a file of an older release never takes the place of another one. The list is no secret: the pages name these files too.
 *
 * Running it again on the same folder gives the same result.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export const RELEASES_FILE = '_releases.json'
/** As many as `web-publish.ts` keeps. */
export const KEEP_RELEASES = 10
/** Cloudflare takes 20,000 files with one version of a Worker on the free plan, and 100,000 on the paid one. */
export const MAX_FILES = 19_000
const AT_ONCE = 16
const TRIES = 3

export interface KeptRelease {
  /** The sum of its files' names: the same build has the same one. */
  id: string
  files: string[]
}

export interface KeepOptions {
  keep?: number
  maxFiles?: number
  read?(url: string): Promise<Response>
  wait?(ms: number): Promise<void>
}

/** What a browser asks for by a name that holds its sum. No dot segment, no source map, nothing outside the folder. */
const ASSET = /^\/assets\/(?:[\w@~+-][\w.@~+-]*\/)*[\w@~+-][\w.@~+-]*$/
const isAsset = (path: unknown): path is string => typeof path === 'string' && ASSET.test(path) && !path.endsWith('.map')

/** The list as a host or a folder gave it; an error when it is not one, so that no deploy drops what is open because of it. */
function releasesOf(text: string, where: string): KeptRelease[] {
  const list = ((): unknown => { try { return JSON.parse(text) } catch { return null } })()
  if (!Array.isArray(list) || list.length === 0 || !list.every((one: Partial<KeptRelease> | null) => typeof one?.id === 'string' && Array.isArray(one.files) && one.files.every(isAsset))) throw new Error(`${where} is not a list of releases`)
  return list as KeptRelease[]
}

export async function keepAssets(dist: string, live: string, o: KeepOptions = {}): Promise<{ kept: number; files: number; missing: string[]; isFirst: boolean }> {
  const root = resolve(dist)
  if (!existsSync(join(root, '_headers.json'))) throw new Error(`${dist} is not a build of the web app or the frames: it has no _headers.json`)
  const host = new URL(live).origin
  const wait = o.wait ?? ((ms: number) => Bun.sleep(ms))
  const read = async (path: string): Promise<Response> => {
    const ask = o.read ?? ((url: string) => fetch(url, { redirect: 'error', signal: AbortSignal.timeout(60_000) }))
    for (let tried = 1; ; tried++) {
      const answer = await ask(`${host}${path}`).catch((error: unknown) => error as Error)
      if (!(answer instanceof Error) && (answer.status === 200 || answer.status === 404)) return answer
      if (tried === TRIES) throw new Error(`${host}${path}: ${answer instanceof Error ? answer.message : `status ${answer.status}`}`)
      await wait(tried * 1_000)
    }
  }

  // what an earlier run of this put here belongs to the releases before
  const listed = join(root, RELEASES_FILE)
  if (existsSync(listed)) {
    const [mine, ...others] = releasesOf(readFileSync(listed, 'utf8'), listed)
    for (const file of others.flatMap((one) => one.files)) if (!mine!.files.includes(file)) rmSync(join(root, `.${file}`), { force: true })
  }
  const all = readdirSync(root, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name).slice(root.length).replaceAll('\\', '/')).filter((path) => path !== `/${RELEASES_FILE}`)
  const files = all.filter(isAsset).sort()
  const own: KeptRelease = { id: createHash('sha256').update(files.join('\n')).digest('hex').slice(0, 16), files }

  const answer = await read(`/${RELEASES_FILE}`)
  const before = answer.status === 404 ? [] : releasesOf(await answer.text(), `${host}/${RELEASES_FILE}`)
  const kept = [own]
  const write = () => writeFileSync(listed, `${JSON.stringify(kept)}\n`)
  const here = new Set(files)
  const missing: string[] = []
  let count = all.filter((path) => !path.endsWith('.map')).length + 1
  for (const release of before.filter((one) => one.id !== own.id).slice(0, (o.keep ?? KEEP_RELEASES) - 1)) {
    const more = release.files.filter((file) => !here.has(file))
    if (count + more.length > (o.maxFiles ?? MAX_FILES)) break
    kept.push(release)
    // first the list, then the files: a run that is cut off here leaves nothing that the next one takes for this build's own
    write()
    const gone = new Set<string>()
    const left = [...more]
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let file = left.pop(); file !== undefined; file = left.pop()) {
        const got = await read(file)
        if (got.status === 404) { gone.add(file); continue }
        const path = join(root, `.${file}`)
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, new Uint8Array(await got.arrayBuffer()))
        here.add(file)
      }
    }))
    missing.push(...[...gone].sort())
    count += more.length - gone.size
    kept[kept.length - 1] = { id: release.id, files: release.files.filter((file) => !gone.has(file)) }
  }
  write()
  return { kept: kept.length - 1, files: here.size - files.length, missing, isFirst: answer.status === 404 }
}

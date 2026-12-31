/**
 * Brings a model of search by meaning (model.ts) to a folder: `bun run models:fetch [granite|sorting|pages] [folder]`. `granite` makes vectors
 * and is the one that is meant when none is named; `sorting` reads what was found once more; `pages` reads what stands on scans and photos. A
 * file that is there with the right checksum is kept; one with another checksum is refused and nothing is left behind.
 * infra/Dockerfile.api and infra/Dockerfile.agent-runtime run it in a stage of its own. Without a folder: `infra/.data/models/<name>`, where the
 * service looks in development. The publisher's site answers 429 to an address many people share, for up to five minutes: this waits.
 */
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { devModelDir, EMBEDDING_MODEL, modelFileUrl, type ModelFiles, MODELS } from './model.ts'

async function checksum(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const part of createReadStream(path)) hash.update(part as Uint8Array)
  return hash.digest('hex')
}

/** Seconds before each further try: a little over the five minutes the publisher's site counts requests in. */
const WAITS = [5, 15, 30, 60, 90, 120]

/** An answer that another try will not change. */
class Refused extends Error {}

export interface FetchModelOptions {
  model?: ModelFiles
  fetch?: typeof fetch
  say?: (line: string) => void
  sleep?: (seconds: number) => Promise<void>
}

export async function fetchModel(dir: string, options: FetchModelOptions = {}): Promise<void> {
  const model = options.model ?? EMBEDDING_MODEL
  const say = options.say ?? (() => {})
  const sleep = options.sleep ?? ((seconds: number) => Bun.sleep(seconds * 1000))
  mkdirSync(dir, { recursive: true })
  for (const file of model.files) {
    const path = join(dir, file.as)
    if (existsSync(path) && (await checksum(path)) === file.sha256) {
      say(`${file.as} is there`)
      continue
    }
    const url = modelFileUrl(model, file)
    say(`${file.as}: ${Math.round(file.bytes / 1e6)} MB from ${url}`)
    const part = `${path}.part`
    for (let tried = 0; ; tried++) {
      try {
        await download(url, part, options.fetch ?? fetch)
        const got = await checksum(part)
        if (got !== file.sha256) throw new Refused(`${url} has the checksum ${got}, not ${file.sha256}`)
        renameSync(part, path)
        break
      } catch (err) {
        const wait = err instanceof Refused ? undefined : WAITS[tried]
        if (wait === undefined) throw err
        say(`${err instanceof Error ? err.message : String(err)}; again in ${wait} s`)
        await sleep(wait)
      } finally {
        rmSync(part, { force: true })
      }
    }
  }
}

async function download(url: string, to: string, get: typeof fetch): Promise<void> {
  const res = await get(url)
  if (!res.ok || !res.body) {
    await res.body?.cancel().catch(() => undefined)
    const message = `${url} answered ${res.status}`
    throw res.status === 429 || res.status >= 500 ? new Error(message) : new Refused(message)
  }
  const out = Bun.file(to).writer()
  try {
    for await (const bytes of res.body as unknown as AsyncIterable<Uint8Array>) {
      out.write(bytes)
      await out.flush()
    }
  } finally {
    await out.end()
  }
}

/** What the command line names. A first word that is no model is a folder, as it was when there was one model only. */
export function askedFor([first, second]: readonly string[]): { model: (typeof MODELS)[keyof typeof MODELS]; dir: string } {
  const isModel = first !== undefined && Object.hasOwn(MODELS, first)
  const model = isModel ? MODELS[first as keyof typeof MODELS] : EMBEDDING_MODEL
  const folder = isModel ? second : first
  return { model, dir: folder ? resolve(folder) : devModelDir(model) }
}

if (import.meta.main) {
  const { model, dir } = askedFor(process.argv.slice(2))
  try {
    await fetchModel(dir, { model, say: (line) => process.stdout.write(`${line}\n`) })
    process.stdout.write(`${model.name} is in ${dir}\n`)
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`)
    process.exit(1)
  }
}

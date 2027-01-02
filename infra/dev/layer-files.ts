/**
 * The large programs that a workspace fetches when somebody asks for them (SHW-6), for the local stack: `/_dev/layers/<file>` on the fake model's port,
 * which every runner container reaches. The first question for a file gets it from its publisher into `infra/.data/layers`; from then on it lies there, so
 * a test needs neither the network nor minutes. The runner checks the sum of what it gets, here as anywhere. Development and test only.
 */
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { MADE_UP_ANDROID } from '../../apps/cloud-runner/src/phone/trial.ts'
import { ANDROID_TOOLS } from '../../apps/cloud-runner/src/phone/version.ts'
import { WEB_EDITOR_LAYER } from '../../apps/cloud-runner/src/web-editor/version.ts'

export const LAYERS_PATH = '/_dev/layers/'
const FOLDER = fileURLToPath(new URL('../.data/layers', import.meta.url))

/** File name → the publisher's address and the size, of the layers that there are. */
export const LAYER_FILES: ReadonlyMap<string, { url: string; bytes: number }> = new Map(
  [WEB_EDITOR_LAYER, ANDROID_TOOLS.emulator, ANDROID_TOOLS.platformTools, ...Object.values(ANDROID_TOOLS.systems)].flatMap(layer => Object.values(layer.archives)).flatMap((archive) => (archive ? [[archive.url.slice(archive.url.lastIndexOf('/') + 1), archive] as const] : [])),
)

export function layerFiles(folder = FOLDER, ask: (url: string) => Promise<Response> = fetch) {
  const coming = new Map<string, Promise<void>>()
  const bring = async (name: string, { url, bytes }: { url: string; bytes: number }): Promise<void> => {
    const place = join(folder, name)
    const part = `${place}.part`
    mkdirSync(dirname(place), { recursive: true })
    try {
      const answer = await ask(url)
      if (!answer.ok || !answer.body) throw new Error(`the publisher answered ${answer.status}`)
      await pipeline(Readable.fromWeb(answer.body as unknown as import('node:stream/web').ReadableStream), createWriteStream(part))
      if (statSync(part).size !== bytes) throw new Error(`the publisher sent ${statSync(part).size} of ${bytes} bytes`)
      renameSync(part, place)
    } finally {
      rmSync(part, { force: true })
    }
  }
  return async (path: string, res: ServerResponse): Promise<void> => {
    const name = path.slice(LAYERS_PATH.length)
    // MCH-8: the made-up Android tools are made here, again for each runner that asks what they are
    if (name === MADE_UP_ANDROID) {
      const { buildMadeUpAndroid } = await import('./fake-android/build.ts')
      const tools = JSON.stringify(await buildMadeUpAndroid(join(folder, 'made-up')))
      res.writeHead(200, { 'content-type': 'application/json' }).end(tools)
      return
    }
    if (/^made-up-[\w-]+\.zip$/.test(name) && existsSync(join(folder, 'made-up', name))) {
      res.writeHead(200, { 'content-type': 'application/zip' })
      await pipeline(createReadStream(join(folder, 'made-up', name)), res).catch(() => {})
      return
    }
    const file = LAYER_FILES.get(name)
    if (!file) {
      res.writeHead(404).end()
      return
    }
    const place = join(folder, name)
    if (!existsSync(place)) {
      if (!coming.has(name)) coming.set(name, bring(name, file).finally(() => coming.delete(name)))
      try {
        await coming.get(name)
      } catch (error) {
        res.writeHead(502, { 'content-type': 'text/plain' }).end(error instanceof Error ? error.message : String(error))
        return
      }
    }
    res.writeHead(200, { 'content-type': 'application/gzip', 'content-length': file.bytes })
    await pipeline(createReadStream(place), res).catch(() => {})
  }
}

/**
 * Makes the archives of the made-up Android tools (MCH-8) as Google gives out the real ones: `emulator`, `platform-tools` with `adb`, and the pictures of two
 * systems, which hold nothing. `made-up-android.json` beside them says what each is, for the runner (`apps/cloud-runner/src/phone/trial.ts`).
 */
import { createHash } from 'node:crypto'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { zipSync, type Zippable } from 'fflate'
import { MADE_UP_ANDROID } from '../../../apps/cloud-runner/src/phone/trial.ts'
import type { AndroidTools } from '../../../apps/cloud-runner/src/phone/version.ts'

const UNIX = 3
/** The same bytes each time: a workspace fetches nothing again when nothing changed. */
const WHEN = new Date('2026-01-01T12:00:00Z')
/** Node.js runs them; the sandbox of the phones names no folder of it. */
const START = '#!/bin/sh\nPATH="/usr/local/bin:$PATH" exec node "$0.mjs" "$@"\n'

async function bundled(name: 'emulator' | 'adb'): Promise<Uint8Array> {
  const made = await Bun.build({ entrypoints: [join(import.meta.dir, `${name}-program.ts`)], target: 'node', format: 'esm' })
  if (!made.success) throw new AggregateError(made.logs, `The made-up ${name} cannot be built`)
  return new Uint8Array(await made.outputs[0]!.arrayBuffer())
}

const text = (words: string) => new TextEncoder().encode(words)
const program = async (top: string, name: 'emulator' | 'adb'): Promise<Zippable> => ({
  [`${top}/${name}`]: [text(START), { os: UNIX, attrs: 0o100755 << 16, mtime: WHEN }],
  [`${top}/${name}.mjs`]: [await bundled(name), { os: UNIX, attrs: 0o100644 << 16, mtime: WHEN }],
})
const system = (api: number): Zippable => ({ 'x86_64/build.prop': [text(`ro.build.version.sdk=${api}\n`), { os: UNIX, attrs: 0o100644 << 16, mtime: WHEN }] })

export async function buildMadeUpAndroid(folder: string): Promise<AndroidTools> {
  mkdirSync(folder, { recursive: true })
  const layer = (name: string, top: string, files: Zippable) => {
    const bytes = zipSync(files)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const file = `made-up-${name}-${sha256.slice(0, 12)}.zip`
    write(join(folder, file), bytes)
    return { name, version: `made-up-${sha256.slice(0, 12)}`, unpackedBytes: 4 << 20, leaves: [], archives: { x64: { url: `https://made-up.test/${file}`, sha256, bytes: bytes.length, top }, arm64: { url: `https://made-up.test/${file}`, sha256, bytes: bytes.length, top } } }
  }
  const tools: AndroidTools = {
    emulator: layer('android-emulator', 'emulator', await program('emulator', 'emulator')),
    platformTools: layer('android-platform-tools', 'platform-tools', await program('platform-tools', 'adb')),
    systems: { 'android-15': layer('android-15', 'x86_64', system(35)), 'android-11': layer('android-11', 'x86_64', system(30)) },
  }
  write(join(folder, MADE_UP_ANDROID), JSON.stringify(tools))
  return tools
}

function write(place: string, bytes: Uint8Array | string): void {
  writeFileSync(`${place}.part`, bytes)
  renameSync(`${place}.part`, place)
}

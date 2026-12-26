/**
 * The Bun release is pinned in places that move together (docs/ci.md, "Bun version"): `bun-version` and
 * `BUN_VERSION` in every workflow, BUN_VERSION in scripts/build/common.ts (the Bun the desktop app bundles), its
 * licence source, and the `oven/bun` images the cloud builds and tests start from. A workflow added with another
 * pin, or one place moved alone, fails here.
 */
import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'fs'
import { join, resolve } from 'path'
import { BUN_VERSION } from '../build/common'

const ROOT = resolve(import.meta.dir, '..', '..')
const read = (path: string) => readFileSync(join(ROOT, path), 'utf-8')
const VERSION = BUN_VERSION.replace(/^bun-v/, '')

const IMAGE_FILES = [
  'infra/Dockerfile.api',
  'infra/Dockerfile.runner',
  'infra/load/fake-llm/Dockerfile',
  'infra/fly/staging/db-relay/Dockerfile',
  'infra/fly/dev/relay/Dockerfile',
  'apps/platform-api/test/fixtures/runner-stub/Dockerfile',
  'apps/platform-api/src/modules/runners/providers/docker-snapshots.ts',
  '.github/workflows/cloud-runner.yml',
]

describe('the Bun pins', () => {
  it('BUN_VERSION names a release', () => {
    expect(BUN_VERSION).toMatch(/^bun-v\d+\.\d+\.\d+$/)
  })

  it('every workflow sets up the same Bun', () => {
    const workflows = readdirSync(join(ROOT, '.github/workflows')).filter(name => /\.ya?ml$/.test(name))
    const pins: Array<{ file: string; pin: string }> = []
    for (const name of workflows) {
      const text = read(`.github/workflows/${name}`)
      for (const match of text.matchAll(/\b(?:bun-version|BUN_VERSION):\s*["']?([^"'\s#]+(?: [^"'\s#]+ }})?)/g)) {
        // `${{ env.BUN_VERSION }}` takes the workflow's own BUN_VERSION, which this loop checks too
        const fromEnv = match[1] === '${{ env.BUN_VERSION }}' && /^\s+BUN_VERSION:/m.test(text)
        pins.push({ file: name, pin: fromEnv ? VERSION : match[1]! })
      }
    }
    expect(pins.length).toBeGreaterThan(0)
    expect(pins.filter(p => p.pin !== VERSION)).toEqual([])
  })

  it('the cloud images and the bundled Bun\'s licence source name the same release', () => {
    const images: Array<{ file: string; tag: string }> = []
    for (const file of IMAGE_FILES) {
      const tags = [...read(file).matchAll(/oven\/bun:([0-9][^\s@'"`]*)/g)].map(m => m[1]!)
      expect({ file, found: tags.length > 0 }).toEqual({ file, found: true })
      for (const tag of tags) images.push({ file, tag })
    }
    expect(images.filter(i => i.tag !== `${VERSION}-slim`)).toEqual([])
    expect(read('scripts/licenses/binaries.json')).toContain(`/${BUN_VERSION}/`)
  })
})

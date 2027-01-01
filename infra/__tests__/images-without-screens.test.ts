/**
 * The images that run on a server hold no part of a screen: React, the pieces of its pages and the desktop app's reports of mistakes stay with the
 * three programs that show screens, which name them themselves or through @nexgile/app-ui (docs/release.md, "The web app, the images and the site").
 * `@nexgile/ui` is in the images for a few modules without a screen, so it names what its screens load under `devDependencies`. Each package in an
 * image is one more that the scanner of a customer asks about.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { productionDependencies } from '../../scripts/licenses/collect.ts'

const root = resolve(import.meta.dir, '../..')
const SCREENS = /^(react|react-dom|react-markdown|jotai|katex|shiki|lucide-react|motion|electron|@sentry\/.+|@radix-ui\/.+|@tiptap\/react|@tailwindcss\/typography)$/

/** What the production install of each image begins with: the `--filter`s of its Dockerfile. */
const IMAGES: Record<string, { dockerfile: string; folders: string[] }> = {
  'the service of Studio': { dockerfile: 'infra/Dockerfile.api', folders: ['apps/platform-api'] },
  'a workspace of Studio': { dockerfile: 'infra/Dockerfile.runner', folders: ['.', 'apps/cloud-runner', 'packages/pi-agent-server'] },
  'the relay': { dockerfile: 'infra/Dockerfile.relay', folders: ['apps/relay'] },
  'a machine of one\'s own': { dockerfile: 'infra/Dockerfile.machine', folders: ['apps/own-machine'] },
}

describe('no part of a screen is in an image that runs on a server', () => {
  for (const [name, { dockerfile, folders }] of Object.entries(IMAGES)) {
    test(`${name} (${dockerfile})`, () => {
      const filters = readFileSync(join(root, dockerfile), 'utf8')
      for (const folder of folders) {
        const { name: workspace } = JSON.parse(readFileSync(join(root, folder, 'package.json'), 'utf8')) as { name: string }
        expect(filters, `${dockerfile} installs ${workspace}`).toMatch(new RegExp(`--filter '?${workspace.replace('/', '\\/')}'?[ ;\\n]`))
      }
      const found = productionDependencies(root, folders.map(folder => join(root, folder)))
      expect(found.length).toBeGreaterThan(10)
      expect(found.filter(one => SCREENS.test(one.name)).map(one => one.chain.join(' > '))).toEqual([])
    })
  }

  test('the rule finds them where a program has screens', () => {
    const names = productionDependencies(root, [join(root, 'apps/web')]).map(one => one.name)
    for (const name of ['react', 'jotai', 'katex', '@sentry/react', '@radix-ui/react-tooltip', '@tiptap/react']) expect(names).toContain(name)
  })
})

/**
 * The licences of the fonts the web app serves itself (WEB-10 step 5), as `dist/licenses/fonts.txt`.
 *
 * Inter and JetBrains Mono are under the SIL Open Font License 1.1, which asks that the licence go
 * with the font files: the build copies each package's LICENSE beside them. OPS-14's
 * THIRD_PARTY_LICENSES.txt (vite-plugins/third-party-licenses.ts) lists them too, with every other
 * package the build includes.
 */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

export const FONT_PACKAGES = ['@fontsource-variable/inter', '@fontsource/jetbrains-mono'] as const
export const FONT_NOTICES_FILE = 'licenses/fonts.txt'

/** The notice text: each package's name, version, licence and LICENSE file. */
/** Node (the Vite config) and Bun (tests) both have `import.meta.url`; only Bun has `import.meta.dir`. */
const HERE = dirname(fileURLToPath(import.meta.url))

export function fontNotices(resolveFrom: string = HERE): string {
  const require = createRequire(join(resolveFrom, 'noop.js'))
  const sections = FONT_PACKAGES.map(name => {
    const manifest = require.resolve(`${name}/package.json`)
    const pkg = JSON.parse(readFileSync(manifest, 'utf8')) as { version: string; license: string }
    const licence = readFileSync(join(dirname(manifest), 'LICENSE'), 'utf8').trim()
    return `${name} ${pkg.version} (${pkg.license})\n${'-'.repeat(80)}\n${licence}\n`
  })
  return `Fonts served by the Nexgile web app\n${'='.repeat(80)}\n\n${sections.join(`\n${'='.repeat(80)}\n\n`)}`
}

export function webFontNotices(): Plugin {
  return {
    name: 'nexgile:web-font-notices',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: FONT_NOTICES_FILE, source: fontNotices() })
    },
  }
}

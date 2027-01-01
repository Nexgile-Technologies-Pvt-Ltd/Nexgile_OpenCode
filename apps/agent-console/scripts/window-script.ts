/**
 * The script for the websites of a company (`src/window/button.ts`) is a plain script and no module, because one line without anything else has to load it.
 * So it is one file that loads no other one, and its names stay inside: a website can have a `page` or a `show` of its own. It is built by itself
 * for that: together with the Console, what both use would become a third file.
 */
import { resolve } from 'node:path'
import { build, type Plugin, type Rollup } from 'vite'

const FILE = 'window.js'
/** As it goes over the line without being compressed. It is a guest on the page of somebody else. */
export const WINDOW_BYTES = 30_000

export async function windowScript(): Promise<string> {
  const built = (await build({
    configFile: false,
    logLevel: 'warn',
    build: { write: false, target: 'es2022', rolldownOptions: { input: resolve(import.meta.dirname, '../src/window/button.ts'), output: { format: 'iife' } } },
  })) as Rollup.RollupOutput
  const [file, ...more] = built.output
  if (more.length > 0) throw new Error(`The script for the websites of a company is ${more.length + 1} files, and has to be one`)
  return file.code
}

export function windowOfVisitors(): Plugin {
  return {
    name: 'console-window-script',
    apply: 'build',
    async generateBundle() {
      const source = await windowScript()
      if (source.split('WINDOW_SETTINGS').length !== 2) this.error('The script for the websites of a company has to name WINDOW_SETTINGS once: the Runtime writes its settings there')
      const bytes = new TextEncoder().encode(source).byteLength
      if (bytes > WINDOW_BYTES) this.error(`The script for the websites of a company has ${bytes} bytes of ${WINDOW_BYTES}`)
      this.info(`The script for the websites of a company has ${bytes} bytes of ${WINDOW_BYTES}`)
      this.emitFile({ type: 'asset', fileName: FILE, source })
    },
  }
}

/**
 * ART-69 (#311): what the `@nexgile/ui` tests share. An app is bundled the way the app compiler (ART-67)
 * bundles one: every bare import answered by its kit module (`artifactKitAppModuleOf`), read from the
 * kit as this run built it, so the tests exercise the module the kit ships. The page links a design
 * style and kit:ui.css; `inlineArtifactKit` puts them (fonts included) into the page, as an export does,
 * and a policy with no network and no eval is first in its head.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import { build, type Plugin } from 'esbuild'
import { artifactKitAppModuleOf } from '../../../../shared/src/artifacts/kit-catalog.ts'
import { inlineArtifactKit } from '../../../../shared/src/artifacts/kit.ts'
import { BUILT_KIT, builtKitReader } from '../../../../shared/src/artifacts/__tests__/kit-source.ts'
import { launchTestBrowser } from '../../../../shared/src/artifacts/__tests__/test-browser.ts'

export type Browser = import('playwright').Browser

/** The run's Chromium (`launchTestBrowser`), or null where none is installed (the tests then skip, like the other kit render tests). */
export async function launchChromium(): Promise<Browser | null> {
  try {
    return await launchTestBrowser()
  } catch {
    return null
  }
}

/** Answers every bare import with its kit module; anything else is an error, as in an app artifact. */
const kitOnly: Plugin = {
  name: 'kit-only',
  setup(build) {
    build.onResolve({ filter: /^[^./]/ }, args => {
      // A Windows path (D:\\…) is a file, not a package (DSK-06)
      if (path.isAbsolute(args.path)) return undefined
      const file = artifactKitAppModuleOf(args.path)
      if (!file) return { errors: [{ text: `"${args.path}" is not in the kit` }] }
      return { path: file, namespace: 'kit' }
    })
    build.onLoad({ filter: /.*/, namespace: 'kit' }, args => ({
      contents: fs.readFileSync(path.join(BUILT_KIT, ...args.path.split('/')), 'utf8'),
      loader: 'js',
    }))
  },
}

/** One script for a page: the app at `entry` (TSX) bundled against the kit's modules only. */
/** The entry an app's build has: mounts the app's default export on `#root`, as the app compiler does. */
export const mountEntry = (app: string) =>
  `import App from ${JSON.stringify(app)}\nimport { createRoot } from 'react-dom/client'\nimport { jsx } from 'react/jsx-runtime'\ncreateRoot(document.getElementById('root')).render(jsx(App, {}))\n`

/** Bundles a page script against the kit's modules; with `mount`, `entry` is an app (a default export) and is mounted. */
export async function bundleApp(entry: string, { mount = false }: { mount?: boolean } = {}): Promise<string> {
  const result = await build({
    ...(mount ? { stdin: { contents: mountEntry(entry), resolveDir: path.dirname(entry), loader: 'js' as const } } : { entryPoints: [entry] }),
    bundle: true,
    write: false,
    format: 'iife',
    jsx: 'automatic',
    target: 'es2020',
    logLevel: 'silent',
    plugins: [kitOnly],
  })
  return result.outputFiles[0]!.text.replace(/<\/(script)/gi, '<\\/$1')
}

export const NO_NETWORK_POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:"

/** A page as an app's built page is: the style and kit:ui.css, `body.ui`, a root, the script; the kit inlined. */
export async function appPage(script: string, style = 'studio', title = 'App'): Promise<string> {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${NO_NETWORK_POLICY}"><title>${title}</title><link rel="stylesheet" href="kit:styles/${style}.css"><link rel="stylesheet" href="kit:ui.css"></head><body class="ui"><div id="root"></div><script>${script}</script></body></html>`
  return inlineArtifactKit(html, builtKitReader())
}

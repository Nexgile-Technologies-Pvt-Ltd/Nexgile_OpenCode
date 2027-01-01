/**
 * The tokens of packages/ui are for three products, and a start of the Console loads all of them, also those that nothing here names. Tailwind leaves out what
 * nobody names of its own variables only. So `vite build` takes out of the first style sheet each variable that no style and no code of the build names.
 */
import { createHash } from 'node:crypto'
import type { Plugin, Rollup } from 'vite'

const DEFINED = /(?<=[{;])(--[\w-]+):[^;{}]*(?:;|(?=\}))/g
const NAMED = /--[\w-]+/g

/** `named`: what the code of the build names, `--took-` for all of ``var(--took-${kind})``. */
export function withoutUnused(css: string, code: Iterable<string>): string {
  const inCode = new Set([...code].flatMap((text) => text.match(NAMED) ?? []))
  const beginnings = [...inCode].filter((name) => name.endsWith('-'))
  // one that only another one names goes with that one
  for (let now = css; ; ) {
    const inStyles = new Set([...now.matchAll(/var\(\s*(--[\w-]+)/g)].map(([, name]) => name!))
    // those of Tailwind and of the tool that writes the styles belong to rules that only they understand
    const isUsed = (name: string): boolean => inStyles.has(name) || inCode.has(name) || /^--(?:tw|lightningcss)-/.test(name) || beginnings.some((one) => name.startsWith(one))
    const next = now.replace(DEFINED, (line, name: string) => (isUsed(name) ? line : ''))
    if (next === now) return now
    now = next
  }
}

type Chunk = Rollup.OutputChunk & { viteMetadata?: { importedCss: Set<string> } }

export function unusedTokens(): Plugin {
  return {
    name: 'console-unused-tokens',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, files) {
      const chunks = Object.values(files).filter((file): file is Chunk => file.type === 'chunk')
      const pages = Object.values(files).filter((file) => file.type === 'asset' && file.fileName.endsWith('.html')) as Rollup.OutputAsset[]
      const code = [...chunks.map((chunk) => chunk.code), ...pages.map((page) => String(page.source))]
      for (const [name, file] of Object.entries(files)) {
        // one that code loads later has its name in that code
        if (file.type !== 'asset' || !name.endsWith('.css') || !pages.some((page) => String(page.source).includes(name)) || chunks.some((chunk) => chunk.code.includes(name))) continue
        const source = withoutUnused(String(file.source), code)
        // a browser keeps a file for good by its name, and what is in this one depends on all others
        const fileName = name.replace(/-[\w-]{8}\.css$/, `-${createHash('sha256').update(source).digest('hex').slice(0, 8)}.css`)
        if (fileName === name) this.error(`The name of ${name} has no sum in it`)
        delete files[name]
        this.emitFile({ type: 'asset', fileName, source })
        for (const page of pages) page.source = String(page.source).replaceAll(name, fileName)
        for (const { viteMetadata } of chunks) if (viteMetadata?.importedCss.delete(name)) viteMetadata.importedCss.add(fileName)
      }
    },
  }
}

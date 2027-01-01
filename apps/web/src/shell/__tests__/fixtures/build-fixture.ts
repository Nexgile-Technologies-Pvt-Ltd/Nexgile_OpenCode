/**
 * Bundles a browser fixture for the shell's browser tests: `bun run build-fixture.ts <entry> <outdir>`.
 * The tests run it in a child process: inside `bun test`, Bun 1.3.10's first `Bun.build` of a graph
 * that reaches `@nexgile/platform-client` and `@nexgile/ui` fails to resolve their relative
 * imports, while the same build in its own process succeeds.
 *
 * The workspace page (WEB-05), the page that keeps it (WorkspaceAppPage) and the messages of a shared chat (SHW-4) mount the shared app, whose modules use Vite's `?url` and `?worker` imports that
 * `Bun.build` cannot read; the fixtures swap that route's page anyway, so the build gets a stub in its place. The
 * Knowledge page's PDF preview (KB-1.3, a lazy chunk) names pdf.js's worker with `?url`: the build gets an empty address
 * for each `?url` import (no fixture draws a PDF, and none dictates: EVR-3 names a worker and a worklet so). The legal
 * pages' texts (OPS-14) are Vite's virtual module `virtual:nexgile-legal-documents` (build/legal-documents.ts): the build
 * gets an empty set of pages, and none of the guides for administrators either (SRC-2, `virtual:nexgile-guides`).
 * The shared app's notices (chat-toast.browser.test.ts) ask for the theme, whose files only Vite can gather: there is none beside the standard one. The texts
 * that a build keeps out of the first page (`virtual:nexgile-locale-en-app`, `-specs`, `-studio`, `-settings` and the others) are empty: here one set has all.
 */
const [entry, outdir] = process.argv.slice(2)
if (!entry || !outdir) {
  console.error('usage: bun run build-fixture.ts <entry> <outdir>')
  process.exit(2)
}
const built = await Bun.build({
  entrypoints: [entry],
  outdir,
  target: 'browser',
  format: 'esm',
  splitting: true,
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env.DEV': 'false' },
  plugins: [{
    name: 'stub-workspace-page',
    setup(build) {
      build.onResolve({ filter: /\/(?:cloud\/agents\/WorkspacePage|WorkspaceAppPage|SharedChatTranscript)$/ }, args => ({ path: args.path, namespace: 'workspace-page-stub' }))
      build.onLoad({ filter: /.*/, namespace: 'workspace-page-stub' }, () => ({ contents: 'export default function WorkspacePage() { return null }\nexport function WorkspaceCreationPage() { return null }', loader: 'js' }))
    },
  }, {
    name: 'stub-url-imports',
    setup(build) {
      build.onResolve({ filter: /\?(?:worker&)?url(?:&no-inline)?$/ }, args => ({ path: args.path, namespace: 'url-import-stub' }))
      build.onLoad({ filter: /.*/, namespace: 'url-import-stub' }, () => ({ contents: 'export default ""', loader: 'js' }))
    },
  }, {
    name: 'no-bundled-themes',
    setup(build) {
      build.onLoad({ filter: /[\\/]context[\\/]ThemeContext\.tsx$/ }, async args => ({ contents: (await Bun.file(args.path).text()).replaceAll('import.meta.glob', '((..._: unknown[]) => ({}))'), loader: 'tsx' }))
    },
  }, {
    name: 'stub-legal-documents',
    setup(build) {
      build.onResolve({ filter: /^virtual:nexgile-legal-documents$/ }, args => ({ path: args.path, namespace: 'legal-documents-stub' }))
      build.onLoad({ filter: /.*/, namespace: 'legal-documents-stub' }, () => ({ contents: 'export default { pages: {}, notices: [] }', loader: 'js' }))
    },
  }, {
    name: 'stub-strings',
    setup(build) {
      build.onResolve({ filter: /^virtual:nexgile-locale-en-[a-z]+$/ }, args => ({ path: args.path, namespace: 'strings-stub' }))
      build.onLoad({ filter: /.*/, namespace: 'strings-stub' }, () => ({ contents: 'export default {}', loader: 'js' }))
      // EVR-5: no other language, and nothing to say about one
      build.onResolve({ filter: /^virtual:nexgile-locales(?:-state)?$/ }, args => ({ path: args.path, namespace: 'languages-stub' }))
      build.onLoad({ filter: /-state$/, namespace: 'languages-stub' }, () => ({ contents: 'export default { stay: [], languages: {} }', loader: 'js' }))
      build.onLoad({ filter: /.*/, namespace: 'languages-stub' }, () => ({ contents: 'export default {}', loader: 'js' }))
    },
  }, {
    name: 'stub-guides',
    setup(build) {
      build.onResolve({ filter: /^virtual:nexgile-guides$/ }, args => ({ path: args.path, namespace: 'guides-stub' }))
      build.onLoad({ filter: /.*/, namespace: 'guides-stub' }, () => ({ contents: 'export default {}', loader: 'js' }))
    },
  }],
})
if (!built.success) {
  console.error(built.logs.map(String).join('\n'))
  process.exit(1)
}

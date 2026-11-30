/**
 * Bundles a browser fixture for the shell's browser tests: `bun run build-fixture.ts <entry> <outdir>`.
 * The tests run it in a child process: inside `bun test`, Bun 1.3.10's first `Bun.build` of a graph
 * that reaches `@nexgile/platform-client` and `@nexgile/ui` fails to resolve their relative
 * imports, while the same build in its own process succeeds.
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
})
if (!built.success) {
  console.error(built.logs.map(String).join('\n'))
  process.exit(1)
}

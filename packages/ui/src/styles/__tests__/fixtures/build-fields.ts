/** Bundles fields-entry.tsx: `bun run build-fields.ts <outdir>`. A process of its own, because `Bun.build` in `bun test` does not find the files of every package. */
const built = await Bun.build({
  entrypoints: [`${import.meta.dir}/fields-entry.tsx`],
  outdir: process.argv[2]!,
  target: 'browser',
  splitting: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  // Vite's address of a worker: no field needs one
  plugins: [{ name: 'no-addresses', setup(build) {
    build.onResolve({ filter: /\?(?:worker&)?url/ }, ({ path }) => ({ path, namespace: 'no-address' }))
    build.onLoad({ filter: /.*/, namespace: 'no-address' }, () => ({ contents: 'export default ""', loader: 'js' }))
  } }],
})
if (!built.success) {
  console.error(built.logs.map(String).join('\n'))
  process.exit(1)
}

export {}

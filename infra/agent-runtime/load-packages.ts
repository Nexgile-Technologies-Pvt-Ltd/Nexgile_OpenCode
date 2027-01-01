/**
 * Loads every npm package that a source of the program names, and says which of them the image does not have (#2098). It runs in the
 * built image, where `trim-packages.ts` has taken out what no program loads: infra/tests/agent-runtime-image.test.ts mounts it there.
 */
const NOT_NPM = /^(?:[./]|node:|bun(?::|$)|@nexgile\/)/
const named = new Map<string, string>()
for (const pattern of ['apps/agent-runtime/src/**/*.ts', 'packages/*/src/**/*.ts', 'infra/agent-runtime/browser/*.ts']) {
  for await (const file of new Bun.Glob(pattern).scan({ cwd: '/app' })) {
    const text = await Bun.file(`/app/${file}`).text()
    const found = [...text.matchAll(/^\s*(?:import|export)\s+(?!type\s)(?:[^'"`;]*?\sfrom\s+)?'([^'\n]+)'/gm), ...text.matchAll(/\bimport\('([^'\n]+)'\)/g)]
    for (const [, name] of found) if (!NOT_NPM.test(name!)) named.set(name!, `/app/${file}`)
  }
}
// what waits for the first question to a vendor is loaded now
for (const [name, file] of [...named]) if (name.endsWith('.lazy')) named.set(name.slice(0, -'.lazy'.length), file)

const failed: Array<{ name: string; file: string; why: string }> = []
for (const [name, file] of named) {
  try {
    await import(Bun.resolveSync(name, file))
  } catch (error) {
    failed.push({ name, file, why: String(error).slice(0, 300) })
  }
}
console.log(JSON.stringify({ loaded: [...named.keys()].sort(), failed }))
process.exit(0)

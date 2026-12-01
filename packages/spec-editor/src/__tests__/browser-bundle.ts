/**
 * Builds src/index.ts for the browser and prints, as one line of JSON, whether it built, its errors, its size and
 * every module a file of the bundle asked for (TipTap and ProseMirror included). imports.test.ts runs it in a Bun
 * process of its own: on Windows, Bun 1.3.10's bundler panicked inside `bun test` ("Expected pretty file path to
 * have only forward slashes", on a spec-model file reached through the workspace link
 * node_modules\@nexgile\spec-model), and that ended the whole unit run (DSK-06).
 */
import { realpathSync } from 'node:fs'
import { join } from 'node:path'

const asked = new Set<string>()
const result = await Bun.build({
  entrypoints: [join(import.meta.dir, '..', 'index.ts')],
  target: 'browser',
  plugins: [
    {
      name: 'module-probe',
      setup(build) {
        build.onResolve({ filter: /.*/ }, (args) => {
          asked.add(args.path)
          // A workspace package by its real path, not through its link in node_modules (see above)
          if (args.path.startsWith('@nexgile/')) return { path: realpathSync.native(Bun.resolveSync(args.path, args.resolveDir)) }
          return undefined
        })
      },
    },
  ],
})
console.log(
  JSON.stringify({
    success: result.success,
    errors: result.logs.filter((log) => log.level === 'error').map(String),
    asked: [...asked],
    size: result.outputs.reduce((sum, output) => sum + output.size, 0),
  }),
)

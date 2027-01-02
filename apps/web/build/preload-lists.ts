/**
 * What a page that loads later asks for ahead of time, without the files of the start. Vite writes beside each `import()` the files that
 * come with it, also those that every visitor has already: the list beside one small button named 74 files, 62 of them from the start.
 * These names were 5 KB of the 250 that the start of the web app may have, and their hashes do not get smaller on the wire.
 *
 * A file of the start is one that **every** page of the build (an entry) imports itself: it stands there before any `import()` runs.
 */
import type { Plugin, Rolldown } from 'vite'

type Bundle = Record<string, Pick<Rolldown.OutputChunk, 'type' | 'fileName' | 'isEntry' | 'imports'> | { type: 'asset' }>

/** The files that every entry of `bundle` is or imports, directly or through others. */
export function filesOfStart(bundle: Bundle): Set<string> {
  const ofEntries = Object.values(bundle).flatMap((chunk) => {
    if (chunk.type !== 'chunk' || !chunk.isEntry) return []
    const files = new Set<string>()
    const add = (fileName: string) => {
      const file = bundle[fileName]
      if (files.has(fileName) || file?.type !== 'chunk') return
      files.add(fileName)
      file.imports.forEach(add)
    }
    add(chunk.fileName)
    return [files]
  })
  return ofEntries.length === 0 ? new Set() : ofEntries.reduce((all, files) => new Set([...all].filter((file) => files.has(file))))
}

export function shortPreloadLists(): Plugin {
  let start = new Set<string>()
  return {
    name: 'web-preload-lists',
    apply: 'build',
    config: () => ({
      build: {
        modulePreload: {
          // The `<link rel="modulepreload">` of the page itself are the files of the start: they stay
          resolveDependencies: (_file, files, { hostType }) => (hostType === 'js' ? files.filter((file) => !start.has(file)) : files),
        },
      },
    }),
    // Before Vite writes the lists
    generateBundle: {
      order: 'pre',
      handler(_options, bundle) {
        start = filesOfStart(bundle as Bundle)
      },
    },
  }
}

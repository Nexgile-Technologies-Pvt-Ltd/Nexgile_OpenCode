/**
 * Where a package of the repository keeps the source of what it publishes. Code of another package that brings it in by
 * its name (`import { total } from '@shop/money'`) is linked to the file that the name stands for. The package's
 * manifest names a built file (`"exports": { ".": "./build/dist/common/index.js" }`), which is in no repository, so the
 * engine looks for its source: below `src` with the first build folder left out, or where the package's `tsconfig.json`
 * says. It does not find it below two build folders, nor when the settings are in another file, and then each use of
 * the package is missing from the graph. `sourcesOf` has further places, looked at after the engine's own; a place
 * counts only when the repository has a file there.
 */
'use strict'

const path = require('node:path')
const threads = require('node:worker_threads')
const { findPythonProjects } = require('./python-projects.cjs')

/** Folders that a build writes into. The names of a kind of module or of a target count only below one of these. */
const OUTPUT = new Set(['dist', 'lib', 'build', 'out', 'output', 'target', 'release', 'esm', 'cjs'])
const BELOW_OUTPUT = new Set([
  ...OUTPUT, 'common', 'commonjs', 'es', 'es5', 'es6', 'es2015', 'es2017', 'es2020', 'es2022', 'esnext', 'mjs', 'umd', 'module', 'modules',
  'types', 'typings', 'node', 'browser', 'bundle', 'bundles', 'development', 'production', 'dev', 'prod',
])

/** Places of the source of `published`, a path inside a package as its manifest has it, without an ending. */
function sourcesOf(published) {
  const parts = path.posix.normalize(String(published).replaceAll('\\', '/')).replace(/\.d\.[cm]?ts$|\.[cm]?[jt]sx?$/, '').split('/').filter(Boolean)
  const places = []
  if (parts[0] === '..' || !OUTPUT.has(parts[0])) return places
  while (parts.length > 1 && BELOW_OUTPUT.has(parts[0])) {
    parts.shift()
    const rest = parts.join('/')
    places.push(...(parts[0] === 'src' ? [rest] : [`src/${rest}`, rest]))
  }
  return places
}

/**
 * Has the engine look at these places too, and at the Python projects of the repository. Worker threads of its own make links between files as well, and each loads
 * the engine again: such a thread starts with this file, which does the same there and then runs the engine's.
 */
function findPackageSources(folder) {
  findPythonProjects(folder)
  const packages = require(path.join(folder, 'dist', 'resolution', 'workspace-packages.js'))
  const own = packages.workspaceEntryCandidates
  packages.workspaceEntryCandidates = (importPath, workspaces) => {
    const found = own(importPath, workspaces)
    const name = [...workspaces.byName.keys()].filter(each => importPath === each || importPath.startsWith(`${each}/`)).sort((a, b) => b.length - a.length)[0]
    const manifest = name === undefined ? undefined : workspaces.manifestByName?.get(name)
    if (!manifest) return found
    const at = workspaces.byName.get(name)
    const published = packages.packageEntryPaths(manifest.fields, importPath.slice(name.length).replace(/^\//, ''))
    return [...new Set([...found, ...published.flatMap(sourcesOf).map(place => (at ? `${at}/${place}` : place))])]
  }
  if (!threads.isMainThread) return
  const Own = threads.Worker
  const resolver = path.join(folder, 'dist', 'resolution', 'resolver-worker.js')
  threads.Worker = class extends Own {
    constructor(file, options) {
      if (file === resolver) super(__filename, { ...options, workerData: { engine: folder, run: resolver } })
      else super(file, options)
    }
  }
}

module.exports = { findPackageSources, sourcesOf }

if (!threads.isMainThread && threads.workerData && threads.workerData.run) {
  findPackageSources(threads.workerData.engine)
  require(threads.workerData.run)
}

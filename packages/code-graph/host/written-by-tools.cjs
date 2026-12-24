/**
 * Scripts and styles that a tool wrote for the browser and somebody committed: minified libraries and bundles. They are
 * not the repository's own code, and they say nothing about who calls what, but the engine reads them as it reads
 * every script. Such a file is one line of a few hundred thousand characters, and for each call of a method on a field
 * (`this.updater.enqueue()`) the engine runs its patterns over the whole line of the class again: the graph of a data
 * portal with `d3.v6.min.js` in its `public` folder was not finished after 17 minutes on one CPU, and Uses never
 * answered (#1281). So a build finds these files first and tells the engine to leave them out, as if the repository's
 * own `nxgraph.json` named them. The code index leaves them out by its own rules (`generated`).
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')

/** What a bundler writes. */
const ENDINGS = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx', '.css'])
/** A file's or a folder's name that says so: `d3.v6.min.js`, `xlsx.core.min.0.19.3.js`, `mermaid.esm.min/chunk-1.mjs`. */
const SAYS_MINIFIED = /\.min(?:\.|$)/i
/** No line that a person wrote is this long. */
const LONGEST_LINE = 20_000
/** Folders that hold no code of the repository, or that the engine never enters. */
const NOT_ENTERED = new Set(['.git', 'node_modules'])
/** Files that are named to the engine, and entries of folders that are looked at. A repository with more keeps the rest. */
const MOST_FILES = 5000
const MOST_ENTRIES = 500_000

/** Whether a line of the file has more than `limit` bytes. */
function hasLineOver(file, limit) {
  let handle
  try {
    handle = fs.openSync(file, 'r')
    const chunk = Buffer.allocUnsafe(64 * 1024)
    let line = 0
    for (;;) {
      const read = fs.readSync(handle, chunk, 0, chunk.length, null)
      if (read === 0) return false
      let from = 0
      for (let at = chunk.indexOf(10, 0); at >= 0 && at < read; at = chunk.indexOf(10, from)) {
        if (line + at - from > limit) return true
        line = 0
        from = at + 1
      }
      line += read - from
      if (line > limit) return true
    }
  } catch {
    return false
  } finally {
    if (handle !== undefined) fs.closeSync(handle)
  }
}

/** The files below `root` that a tool wrote, as paths from it with forward slashes. `skip` names folders at the root. */
function writtenByTools(root, skip = []) {
  const found = []
  const folders = ['']
  const skipped = new Set([...NOT_ENTERED, ...skip])
  let entries = 0
  while (folders.length > 0 && found.length < MOST_FILES && entries < MOST_ENTRIES) {
    const folder = folders.pop()
    let list
    try {
      list = fs.readdirSync(path.join(root, folder), { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of list) {
      entries += 1
      const rel = folder ? `${folder}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (!skipped.has(entry.name)) folders.push(rel)
        continue
      }
      if (!entry.isFile() || !ENDINGS.has(path.extname(entry.name).toLowerCase())) continue
      if (rel.split('/').some(part => SAYS_MINIFIED.test(part)) || hasLineOver(path.join(root, rel), LONGEST_LINE)) found.push(rel)
      if (found.length >= MOST_FILES) break
    }
  }
  return found.sort()
}

/** A path as a pattern of an ignore file that names this path and no other. */
const asPattern = rel => `/${rel.replace(/[\\[\]*?]/g, '\\$&').replace(/ $/, '\\ ')}`

/**
 * Has the engine leave the files of `root` out that a tool wrote, as if the repository's `nxgraph.json` excluded them. The
 * engine asks for that list whenever it walks a folder; what the repository says itself stays. Answers how many they are.
 */
function leaveOutWrittenByTools(folder, root, skip = []) {
  const patterns = writtenByTools(root, skip).map(asPattern)
  if (patterns.length === 0) return 0
  const settings = require(path.join(folder, 'dist', 'project-config.js'))
  const own = settings.loadExcludePatterns
  const here = path.resolve(root)
  settings.loadExcludePatterns = asked => (path.resolve(asked) === here ? [...own(asked), ...patterns] : own(asked))
  return patterns.length
}

module.exports = { asPattern, hasLineOver, leaveOutWrittenByTools, writtenByTools, LONGEST_LINE }

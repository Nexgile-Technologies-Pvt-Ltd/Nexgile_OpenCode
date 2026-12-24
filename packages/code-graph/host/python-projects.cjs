/**
 * Python code of a repository that holds several projects side by side, each in a folder with a `setup.py` or a
 * `pyproject.toml` (`st2common/st2common/util/date.py` beside `st2reactor/`). A module of one brings in a module of
 * another by its name (`from st2common.util import date`). The engine links the two when the first project's manifest
 * says that it needs the other; when a Makefile, a script or an image puts them together, the manifest does not say it.
 * The engine then takes the module for one from outside, and each of its uses is missing from the graph without a word.
 *
 * So a module that the engine finds nowhere is looked for in the projects of the repository. It counts only when one
 * project alone has a module of that name at the top of its folder (or of its `src`), so a `tests/unit/base.py` that
 * five projects have is still nobody's.
 */
'use strict'

const path = require('node:path')

const MARKERS = ['pyproject.toml', 'setup.py', 'setup.cfg']

/** The Python files by their name, for each of the engine's contexts. */
const byName = new WeakMap()

function filesCalled(name, context) {
  let index = byName.get(context)
  if (!index) {
    byName.set(context, (index = new Map()))
    for (const file of context.getAllFiles()) {
      if (!file.endsWith('.py')) continue
      const normal = file.replaceAll('\\', '/')
      const base = path.posix.basename(normal)
      const same = index.get(base)
      if (same) same.push(normal)
      else index.set(base, [normal])
    }
  }
  return index.get(name) ?? []
}

/** Whether the modules directly in `folder` are those of a project of the repository. The repository's own top folder is the engine's. */
function isProject(folder, context) {
  const marked = at => MARKERS.some(marker => context.fileExists(at ? `${at}/${marker}` : marker))
  return folder !== '' && (marked(folder) || (path.posix.basename(folder) === 'src' && marked(path.posix.dirname(folder).replace(/^\.$/, ''))))
}

/** The file of `name` (`st2common.util.date`) in the one project that has it, or null. */
function moduleOfProject(name, context) {
  if (!name || name.startsWith('.')) return null
  const place = name.replaceAll('.', '/')
  const found = new Map()
  for (const ending of [`${place}.py`, `${place}/__init__.py`]) {
    for (const file of filesCalled(path.posix.basename(ending), context)) {
      if (!file.endsWith(`/${ending}`)) continue
      const folder = file.slice(0, -ending.length - 1)
      if (!found.has(folder) && isProject(folder, context)) found.set(folder, file)
    }
    if (found.size > 1) return null
  }
  return found.size === 1 ? [...found.values()][0] : null
}

/** Has the engine look there last. It never asks for a module of Python's own library. */
function findPythonProjects(folder) {
  const last = require(path.join(folder, 'dist', 'resolution', 'python-image-modules.js'))
  const { pythonImageModule: own, clearPythonImageMemos: clear } = last
  last.pythonImageModule = (name, from, context) => own(name, from, context) ?? moduleOfProject(name, context)
  last.clearPythonImageMemos = context => {
    byName.delete(context)
    return clear(context)
  }
}

module.exports = { findPythonProjects, moduleOfProject }

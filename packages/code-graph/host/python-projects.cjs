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
 *
 * Before that it is looked for beside the file, since a program often puts a folder of its own on the path when it starts: a
 * plugin's `lib` (`from environ import get_environ` in `examples/actions/isprime.py` is `examples/lib/environ.py`), the
 * `actions` that its `tests` try, the folder that holds a package. The nearest folder around the file wins, and a module inside
 * a package (`opscommon/transport/kombu.py`) is never the one that another file calls by its last name alone.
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

/**
 * The file of `name` near the file `from`: in a folder around it, or in one directly below such a folder that no
 * `__init__.py` makes a package of, or that is called `lib`. Null when the nearest place has two.
 */
function moduleNearby(name, from, context) {
  if (!name || name.startsWith('.') || !from) return null
  const own = from.replaceAll('\\', '/')
  const place = name.replaceAll('.', '/')
  const isLib = folder => path.posix.basename(folder) === 'lib'
  const isPackage = folder => context.fileExists(`${folder}/__init__.py`)
  let nearest = ''
  let found = []
  for (const ending of [`${place}.py`, `${place}/__init__.py`]) {
    for (const file of filesCalled(path.posix.basename(ending), context)) {
      if (file === own || !file.endsWith(`/${ending}`)) continue
      const folder = file.slice(0, -ending.length - 1)
      const above = path.posix.dirname(folder).replace(/^\.$/, '')
      const around = own.startsWith(`${folder}/`) ? folder : above === '' || own.startsWith(`${above}/`) ? above : null
      // Every file of a repository is below its top: there a folder counts by its name only
      if (around === null || (isPackage(folder) ? !isLib(folder) : around === '' && !isLib(folder))) continue
      if (around.length > nearest.length) found = []
      if (around.length < nearest.length) continue
      nearest = around
      found.push(file)
    }
  }
  return found.length === 1 ? found[0] : null
}

/** Has the engine look there last. It never asks for a module of Python's own library. */
function findPythonProjects(folder) {
  const last = require(path.join(folder, 'dist', 'resolution', 'python-image-modules.js'))
  const { pythonImageModule: own, clearPythonImageMemos: clear } = last
  last.pythonImageModule = (name, from, context) => own(name, from, context) ?? moduleNearby(name, from, context) ?? moduleOfProject(name, context)
  last.clearPythonImageMemos = context => {
    byName.delete(context)
    return clear(context)
  }
}

module.exports = { findPythonProjects, moduleNearby, moduleOfProject }

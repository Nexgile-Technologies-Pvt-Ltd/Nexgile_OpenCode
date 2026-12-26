/**
 * Which object of SAP a file belongs to, by its path (IMP-9): as abapGit writes them (`zcl_order.clas.testclasses.abap`,
 * `#acme#cl_log.clas.xml`), and plain `.abap` files. An object is what SAP calls one: a class with its texts and tests, a
 * function group with all its functions.
 *
 * Browser-safe and free of Node imports.
 */
import type { PlacedFile } from './salesforce-files.ts'

/** The types that hold settings, tables, values or texts, and no program. */
export const SAP_SETTINGS: ReadonlySet<string> = new Set([
  'DOMA', 'DTEL', 'TABL', 'TTYP', 'VIEW', 'MSAG', 'TABU', 'SHLP', 'ENQU', 'TOBJ', 'VCLS', 'NROB', 'PARA', 'AUTH', 'SUSO', 'SUSC', 'ACGR', 'DEVC', 'TRAN', 'CHDO', 'PINF', 'W3MI', 'W3HT', 'STYL',
  'SICF', 'SUSH', 'SUCU', 'UDMO', 'SPLO', 'SPPF', 'AVAS', 'CUS0', 'CUS1', 'CUS2', 'JOBD', 'SMTG', 'NONT', 'RONT',
])
const TEXT_RE = /\.(?:abap|xml|json|asddls|asdcls|asbdef|asddlxs|assrvd|js|html?)$/i
/** What starts what abapGit writes: a name, four characters of the type, then parts. */
const FILE_RE = /^([^.]+)\.([a-z0-9]{4})(?:\.[^/]*)?\.([a-z0-9]+)$/i

/** `#acme#cl_log` is `/ACME/CL_LOG`. */
const nameOf = (text: string): string => text.replace(/#/g, '/').replace(/^\(([^)]+)\)/, '/$1/').toUpperCase()

/**
 * The package a folder is: abapGit names it by the folder alone when that is a whole name (`zorder`, `#acme#order`), else it is a part of
 * the package above it (`zorder/ui` is `ZORDER_UI`), up to the folder the repository begins with.
 */
function packageOf(folder: string): string {
  const folders = folder.split('/').filter(Boolean)
  const parts: string[] = []
  while (folders.length > 0) {
    const last = folders.pop()!
    // `src` holds the package that the repository was made from, whose name no file says
    if (parts.length > 0 && last.toLowerCase() === 'src') break
    parts.unshift(nameOf(last))
    if (OWN_RE.test(parts[0]!)) break
  }
  return parts.join('_')
}

/** What the file at `path` is of on SAP, as far as its path can say; null for any other file. */
export function sapFile(path: string): PlacedFile | null {
  const at = path.lastIndexOf('/')
  const base = path.slice(at + 1)
  const folder = path.slice(0, Math.max(0, at))
  const [, name, type, ending] = FILE_RE.exec(base) ?? []
  if (name && type && ending) {
    const isPackage = type.toLowerCase() === 'devc'
    const isCode = /^(?:abap|asddls|asdcls|asbdef|asddlxs|assrvd)$/i.test(ending)
    const isTable = type.toLowerCase() === 'tabu'
    if (isCode || isTable || ending.toLowerCase() === 'xml') {
      return { type: type.toUpperCase(), name: isPackage ? packageOf(folder) || nameOf(name) : nameOf(name), folder, role: 'main', read: isCode || isTable ? 'yes' : 'check' }
    }
    // the bytes of a web object beside its `.xml`
    return { type: type.toUpperCase(), name: nameOf(name), folder, role: 'part', read: TEXT_RE.test(base) ? 'yes' : 'no' }
  }
  const alone = /^([^.]+)\.abap$/i.exec(base)
  return alone ? { type: 'PROG', name: nameOf(alone[1]!), folder, role: 'main', read: 'yes' } : null
}

/** Names a team gives: `Z…`, `Y…`, and a name space that is not one of SAP's. */
const OWN_RE = /^(?:[ZY]|\/(?!SAP|BI0|BIC|1)[A-Z0-9_]+\/)/
/** What SAP puts before the name of a lock, a module pool or a function group. */
const WITH_HEAD_RE: Readonly<Record<string, RegExp>> = { ENQU: /^E[ZY]/, PROG: /^(?:SAP[DLM]|[LM])[ZY]/, REPS: /^(?:SAP[DLM]|[LM])[ZY]/ }

/** A package is always the team's: abapGit writes the folders of the package that a repository was made from, and only a team's has one. */
export const isOwnSapName = (type: string, name: string): boolean => type === 'DEVC' || OWN_RE.test(name) || (WITH_HEAD_RE[type]?.test(name) ?? false)

/** The includes that SAP made for customers: of a customer exit (`ZXVVAU01`), and the older `…ZZ` (`MV45AFZZ`). */
export const isSapExitInclude = (type: string, name: string): boolean => type === 'PROG' && (/^ZX[A-Z0-9]{3,4}[UZTEFO]\d\d$/.test(name) || (/^(?:[MLR][A-Z0-9]{2,30})ZZ$/.test(name) && !isOwnSapName(type, name)))

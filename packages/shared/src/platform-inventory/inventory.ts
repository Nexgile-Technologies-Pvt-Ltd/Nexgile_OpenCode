/**
 * What a project has on SAP or Salesforce, from the files of its repositories (IMP-9): each component once, as standard,
 * configured or custom, with the way it was made and what it uses of the platform.
 *
 * It is made in three steps, so that a host is asked for each file once:
 * 1. `placeOf` says by a file's path which component it belongs to, and whether its text is needed.
 * 2. `factsOf` reads one file. The facts of a file hold as long as its text does, so they can be kept by its blob.
 * 3. `inventoryOf` puts the files of one repository together.
 *
 * Every file that belongs to a platform is in exactly one component; the others are counted (`others`). Facts hold names, never
 * a line of code, and what looks like a secret is taken out before a name is read.
 *
 * Browser-safe and free of Node imports.
 */
import { platformOf } from '../codebase-index/metadata-symbols.ts'
import { isPlatformFile, languageOfClass } from '../codebase-index/platform-code.ts'
import { redactSecretsInText } from '../utils/redaction.ts'
import { apiCallsIn, API_CALLS_MAX, versionNumber } from './api-versions.ts'
import { itsOwnName, NAMES_MAX, objectOfPool, usesIn, withoutComments } from './names.ts'
import { salesforceFile, salesforceOwner, type PlacedFile } from './salesforce-files.ts'
import { isOwnSapName, isSapExitInclude, SAP_SETTINGS, sapFile } from './sap-files.ts'
import { wayOf, type InventoryPlatform, type InventoryWay, type ObjectOrigin } from './ways.ts'

/** Changes when the same text gives other facts: what was kept before is read again. */
export const FACTS_VERSION = 3
/** Files of a component that are named; the others are counted. */
export const FILES_NAMED = 40
/** A program longer than this is data. */
export const INVENTORY_FILE_BYTES = 2 * 1024 * 1024

export interface PlatformFile extends PlacedFile {
  platform: InventoryPlatform
}

export function placeOf(path: string): PlatformFile | null {
  const salesforce = salesforceFile(path)
  if (salesforce) return { platform: 'salesforce', ...salesforce }
  const sap = sapFile(path)
  return sap && { platform: 'sap', ...sap }
}

/** What the text of one file says. */
export interface FileFacts {
  /** The text is not what the path says: a class of LaTeX, a page of another program. */
  not?: true
  apiVersion?: number
  calls?: Array<{ version: number; line: number }>
  uses?: string[]
  /** What says how it was made: the kind of an enhancement, an append structure, marks of a change, a copy. */
  made?: 'badi' | 'classic' | 'hook' | 'append' | 'extend' | 'marks' | 'copy' | 'process' | 'rules' | 'additions'
  /** The program it is a copy of, or that it is put into. */
  of?: string
  /** The line that says so. */
  line?: number
}

const ending = (path: string): string => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? ''

/** Which reader a file needs: with the blob it says which facts are kept. */
export const factsKind = (path: string): string => {
  const base = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  return (base.endsWith('-meta.xml') ? `${base.slice(0, -9).split('.').pop()}-meta` : ending(base)).slice(0, 40)
}

function salesforceFacts(path: string, file: PlacedFile, lines: readonly string[], text: string): FileFacts {
  const isMeta = path.toLowerCase().endsWith('-meta.xml')
  const isXml = isMeta || platformOf(lines) !== undefined
  if (file.read === 'check') {
    const [type] = [file.type]
    // the whole text of a class or trigger of an installed package: Salesforce gives its name and never its code
    const isHidden = (type === 'ApexClass' || type === 'ApexTrigger') && text.trim() === '(hidden)'
    const isIt = type === 'ApexClass' ? languageOfClass(lines) === 'Apex' : type === 'ApexTrigger' ? isPlatformFile('Apex', lines) : type === 'ApexPage' || type === 'ApexComponent' ? isPlatformFile('Visualforce', lines) : platformOf(lines) === 'salesforce'
    if (!isIt && !isHidden) return { not: true }
  }
  const facts: FileFacts = {}
  const version = isXml ? versionNumber(/<apiVersion>\s*([\d.]+)\s*<\/apiVersion>/.exec(text)?.[1] ?? '') : null
  if (version !== null) facts.apiVersion = version
  if (isXml) {
    if (file.type === 'Flow' && /<processType>\s*(?:Workflow|InvocableProcess|CustomEvent)\s*<\/processType>/.test(text)) facts.made = 'process'
    if (file.type === 'Workflow' && /<rules>/.test(text)) facts.made = 'rules'
    // the older format has what a team added to an object of Salesforce in the object's own file
    if (file.type === 'CustomObject' && /<fullName>[^<]*__c<|<(?:validationRules|recordTypes|webLinks|businessProcesses|sharingReasons)>/.test(text)) facts.made = 'additions'
  }
  // of a file of settings only what stands in its elements: their names are the same in all of them
  const words = isXml ? text.replace(/<[/?!]?[\w][^<>]*>/g, ' ') : text
  facts.uses = usesIn('salesforce', withoutComments(words, /\.(?:html|page|component|cmp|app|evt|intf)$/i.test(path) ? 'markup' : 'apex'))
  return facts
}

/** Where a program says that it was copied, in the comment above its code. */
const COPIED_RE = /\b(?:cop(?:y|ied)|cloned?|kopie|kopiert|abkopiert)\b/i
const COPIED_OF_RE = /\b(?:of|from|von|vom|aus)\b/i
const HEAD_LINES = 60
const SAP_PROGRAM_RE = /(?<![\w/])(?:SAP[A-Z0-9_]{4,}|[A-X][A-Z0-9]+(?:_[A-Z0-9]+)*)(?![\w])/g

function copiedFrom(lines: readonly string[]): { of: string; line: number } | null {
  for (let i = 0; i < Math.min(HEAD_LINES, lines.length); i++) {
    const text = lines[i]!
    if (!/^\s*["*]/.test(text)) continue
    const at = text.search(COPIED_RE)
    const rest = at < 0 ? '' : text.slice(at)
    const link = COPIED_OF_RE.exec(rest)
    // a name in capitals with a digit or a line in it: a word in capitals is none
    const name = link && [...rest.slice(link.index).matchAll(SAP_PROGRAM_RE)].map(m => m[0]).find(n => n.length >= 5 && /[\d_]|^SAP/.test(n))
    if (name) return { of: name, line: i + 1 }
  }
  return null
}

/** What stays of the name of SAP's program in the name of its copy: `ZSAPMV45A`, `Z_RVADOR01`. */
function copiedName(name: string): string | null {
  const own = /^[ZY]_?(SAP[A-Z0-9]{4,}|R[BCFHKLMPQSVW][A-Z0-9]{3,9})$/.exec(name)?.[1]
  return own && /\d/.test(own) && !/^(?:RFC|RPT|RCV)/.test(own) ? own : null
}

function sapFacts(path: string, file: PlacedFile, lines: readonly string[], text: string): FileFacts {
  const isXml = /\.xml$/i.test(path)
  if (file.read === 'check' && platformOf(lines) !== 'abapgit') return { not: true }
  const facts: FileFacts = { uses: usesIn('sap', isXml ? text : withoutComments(text, 'abap'), isXml) }
  const said = (made: NonNullable<FileFacts['made']>, of?: string | null, line?: number) => Object.assign(facts, { made, ...(of ? { of } : {}), ...(line ? { line } : {}) })
  if (isXml) {
    const element = (name: string) => new RegExp(`<${name}>([^<]{1,60})</`).exec(text)?.[1]?.trim()
    if (file.type === 'ENHO') {
      const tool = element('TOOL')
      const program = element('PGMNA') ?? element('ORG_MAIN_NAME') ?? element('PROGRAMNAME') ?? element('ORG_OBJ_NAME')
      said(tool === 'BADI_IMPL' ? 'badi' : 'hook', program ? objectOfPool(program) : element('SPOT_NAME'))
    }
    if (file.type === 'TABL' && element('TABCLASS') === 'APPEND') said('append', element('SQLTAB'))
    return facts
  }
  if (/^(?:asddls|asbdef|asddlxs)$/.test(ending(path))) {
    const extended = /\b(?:extend\s+(?:custom\s+|abstract\s+)?(?:view(?:\s+entity)?|entity|behavior\s+for)|annotate\s+(?:view|entity))\s+([\w/]+)/i.exec(withoutComments(text, 'apex'))
    if (extended) said('extend', extended[1]!.toUpperCase())
    return facts
  }
  if (!isOwnSapName(file.type, file.name)) {
    // the lines that SAP's own editor writes around each change of a standard program
    const mark = lines.findIndex(l => /^\s*\*\{\s+(?:INSERT|REPLACE|DELETE)\b/i.test(l))
    if (mark >= 0) said('marks', null, mark + 1)
  } else {
    const copy = copiedFrom(lines)
    if (copy) said('copy', copy.of, copy.line)
  }
  return facts
}

/** What one file says. `path`: with its folders, as `placeOf` got it. */
export function factsOf(path: string, file: PlatformFile, text: string): FileFacts {
  const clean = redactSecretsInText(text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'))
  const lines = clean.split('\n').map(line => (line.length > 5_000 ? line.slice(0, 5_000) : line))
  const read = file.platform === 'sap' ? sapFacts(path, file, lines, clean) : salesforceFacts(path, file, lines, clean)
  if (read.not) return read
  // versions of Salesforce's API are called from anywhere: a program of SAP can talk to Salesforce
  const calls = apiCallsIn(lines)
  if (calls.length > 0) read.calls = calls
  if (read.uses?.length === 0) delete read.uses
  return read
}

export interface PlatformObject {
  platform: InventoryPlatform
  /** As the platform calls it: `ApexClass`, `CLAS`. */
  type: string
  name: string
  /** The same in the next inventory of the repository. */
  key: string
  class: ObjectOrigin
  way: InventoryWay
  /** What says so, when it is not the type or the name alone. */
  of: string | null
  at: { path: string; line: number } | null
  files: string[]
  fileCount: number
  /** Of Salesforce: what it was saved with. */
  apiVersion: number | null
  calls: Array<{ version: number; path: string; line: number }>
  uses: string[]
  /** Another one when any of its files is another one. */
  print: string
}

export interface InventoryFile {
  path: string
  /** Git's checksum of the file; '' when it is not known. */
  sha: string
  /** Null: its text was not read, or need not be. */
  facts: FileFacts | null
}

type Made = Pick<FileFacts, 'made' | 'of' | 'line'> & { path: string }

function salesforceWay(type: string, name: string, made: Made | undefined): InventoryWay {
  const owner = salesforceOwner({ type, name })
  if (owner === 'package') return 'package'
  if (owner === 'salesforce') return made?.made === 'additions' ? 'settings' : 'standard'
  if (type === 'ApexClass') return 'apex'
  if (type === 'ApexTrigger') return 'trigger'
  if (['ApexPage', 'ApexComponent', 'AuraDefinitionBundle', 'LightningComponentBundle', 'StaticResource'].includes(type)) return 'page'
  if (made?.made === 'process' || made?.made === 'rules') return 'old_automation'
  return type === 'Flow' || type === 'FlowDefinition' ? 'flow' : 'settings'
}

function sapWay(type: string, name: string, made: Made | undefined): { way: InventoryWay; of?: string } {
  if (type === 'ENHO' || type === 'ENHC') return { way: made?.made === 'badi' ? 'extension' : 'enhancement' }
  if (type === 'SXCI' || type === 'CMOD' || isSapExitInclude(type, name)) return { way: 'exit' }
  if (made?.made === 'append' || made?.made === 'extend' || (type === 'TABL' && /^CI_/.test(name))) return { way: 'extension' }
  if (!isOwnSapName(type, name)) return { way: made?.made === 'marks' ? 'modification' : type === 'TABU' ? 'settings' : 'standard' }
  if (SAP_SETTINGS.has(type)) return { way: 'settings' }
  const copy = made?.made === 'copy' ? made.of : type === 'PROG' ? copiedName(name) : null
  return copy ? { way: 'copy', of: copy } : { way: 'program' }
}

/** Files whose component needs one of them to be there: a folder with only loose files is no component. */
interface Group {
  file: PlatformFile
  hasMain: boolean
  not: boolean
  files: InventoryFile[]
}

/** The components of one repository, and how many of its files belong to none. */
export function inventoryOf(all: Iterable<InventoryFile>, print: (parts: readonly string[]) => string): { objects: PlatformObject[]; files: number; others: number } {
  const groups = new Map<string, Group>()
  let others = 0
  for (const f of all) {
    const file = placeOf(f.path)
    if (!file) {
      others++
      continue
    }
    const id = [file.platform, file.type, file.name.toLowerCase(), file.folder].join('\n')
    const group = groups.get(id) ?? { file, hasMain: false, not: false, files: [] }
    group.hasMain ||= file.role === 'main' && !f.facts?.not
    group.not ||= f.facts?.not === true
    group.files.push(f)
    groups.set(id, group)
  }
  const objects: PlatformObject[] = []
  let files = 0
  const keys = new Map<string, number>()
  for (const g of groups.values()) {
    if (!g.hasMain || g.not) {
      others += g.files.length
      continue
    }
    files += g.files.length
    objects.push(objectOf(g, print))
    const key = objects.at(-1)!.key
    keys.set(key, (keys.get(key) ?? 0) + 1)
  }
  // of two with one name in two packages, each is known by its folder too
  for (const o of objects) if (keys.get(o.key)! > 1) o.key = `${o.key} ${o.files[0]!.slice(0, o.files[0]!.lastIndexOf('/')).toLowerCase()}`
  objects.sort((a, b) => (a.platform === b.platform ? 0 : a.platform < b.platform ? -1 : 1) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  return { objects, files, others }
}

function objectOf({ file, files: unsorted }: Group, print: (parts: readonly string[]) => string): PlatformObject {
  const { platform, type, name } = file
  const files = [...unsorted].sort((a, b) => (a.path < b.path ? -1 : 1))
  const made = files.flatMap((f): Made[] => (f.facts?.made ? [{ ...f.facts, path: f.path }] : []))[0]
  const { way, of } = platform === 'sap' ? sapWay(type, name, made) : { way: salesforceWay(type, name, made), of: undefined }
  const from = made && (platform === 'sap' ? way !== 'program' && way !== 'settings' && way !== 'standard' : true) ? made : undefined
  const uses = new Set<string>()
  // of an object of the vendor, also when the team only has settings in it: what is said of itself
  if (platform === 'sap' ? !isOwnSapName(type, name) : salesforceOwner({ type, name }) === 'salesforce') uses.add(itsOwnName(platform, name))
  // what is said of SAP's program is said of an enhancement in it and of its copy, too
  const belongsTo = from?.of ?? of ?? null
  if (platform === 'sap' && belongsTo) uses.add(itsOwnName(platform, belongsTo))
  for (const f of files) for (const use of f.facts?.uses ?? []) if (uses.size < NAMES_MAX) uses.add(use)
  return {
    platform,
    type,
    name,
    key: `${platform} ${type}:${name}`.toLowerCase(),
    class: wayOf(platform, way)!.class,
    way,
    of: belongsTo,
    at: from?.line ? { path: from.path, line: from.line } : null,
    files: files.slice(0, FILES_NAMED).map(f => f.path),
    fileCount: files.length,
    apiVersion: files.map(f => f.facts?.apiVersion).find(v => v !== undefined) ?? null,
    calls: files.flatMap(f => (f.facts?.calls ?? []).map(c => ({ ...c, path: f.path }))).slice(0, API_CALLS_MAX),
    uses: [...uses],
    print: print(files.map(f => `${f.path}\n${f.sha}`)),
  }
}

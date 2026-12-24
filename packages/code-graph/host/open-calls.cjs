/**
 * Calls that the engine could not link. `self._lte_processor.get_sub_profile(imsi)` names a method, and nothing in Python
 * says whose it is, so the engine keeps the call without a link and its lists of callers, callees and dependents leave it
 * out. An agent reads such a list as complete: "no production code calls it, the risk is low". So the answers name these
 * calls too, as ones that may be of the thing, never as links.
 *
 * Two calls are of one thing only when they can be: the name is the same, the languages can call each other, a call on
 * something (`a.b()`) is of a method, or of a function through its module, and a bare one (`b()`) of a function. What is
 * called on something the file imports from outside of this repository (`json.loads()`) is that library's.
 */
'use strict'

/** Languages whose code calls each other by the same names. */
const FAMILIES = [['typescript', 'tsx', 'javascript', 'jsx', 'vue', 'svelte', 'astro'], ['c', 'cpp', 'objc', 'cuda'], ['java', 'kotlin', 'scala', 'groovy'], ['csharp', 'vbnet', 'razor']]
const familyOf = new Map(FAMILIES.flatMap(family => family.map(language => [language, family[0]])))
const family = language => familyOf.get(language) ?? language

const CALLED = new Set(['method', 'function', 'constructor'])
const OWN = new Set(['self', 'this', 'cls', 'super', 'super()', '@'])
const LISTED = 10
/** A name with more calls than this, or more things of it (`get`, `Error`), says little about whose it is. */
const COMMON_CALLS = 50
const COMMON_THINGS = 20
const LISTED_OF_COMMON = 3
/** How many of one name are looked at. */
const LOOKED_AT = 5_000
const NAMED = 3

/** `a.b?.c` in its parts: `a`, `b`, `c`. */
const partsOf = name => name.split(/\?\.|->|::|\.|#|:/).map(part => part.trim()).filter(Boolean)
const foldersOf = file => file.split('/').slice(0, -1)
/** How many folders two files share, from the root on. */
const shared = (a, b) => {
  const [one, other] = [foldersOf(a), foldersOf(b)]
  let at = 0
  while (at < one.length && at < other.length && one[at] === other[at]) at++
  return at
}

/** `isTest`: whether a file holds tests, whose calls come last. */
function openCalls(db, isTest) {
  // `a.b[0].call()` is kept as `call`: that something stands before it shows in where the call and where its name begin
  const what = "reference_name AS name, line, file_path AS file, language, (name_line, name_col) <> (line, col) AS isOn"
  const refsNamed = db.prepare(`SELECT from_node_id AS source, ${what} FROM unresolved_refs
    WHERE status = 'failed' AND name_tail = ? AND reference_kind = 'calls' ORDER BY file_path, line LIMIT ${LOOKED_AT}`)
  const refsFrom = db.prepare(`SELECT name_tail AS tail, ${what} FROM unresolved_refs
    WHERE status = 'failed' AND from_node_id = ? AND reference_kind = 'calls' ORDER BY line`)
  const importsOf = db.prepare("SELECT reference_name AS name FROM unresolved_refs WHERE status = 'failed' AND reference_kind = 'imports' AND file_path = ?")
  const nodesNamed = db.prepare(`SELECT name, kind, language, file_path AS filePath, start_line AS startLine FROM nodes WHERE name = ? LIMIT ${LOOKED_AT}`)
  const nodeOf = db.prepare('SELECT id, name, kind, file_path AS filePath, start_line AS startLine FROM nodes WHERE id = ?')

  const imported = new Map()
  /** What a file imports that is not in this repository: a module by its last part, as the code calls it. */
  const foreign = file => {
    if (!imported.has(file)) imported.set(file, new Set(importsOf.all(file).flatMap(({ name }) => [name, name.split(/[/.]/).pop()])))
    return imported.get(file)
  }

  /** Whether the call `ref` can be one of `thing`. */
  const fits = (ref, thing) => {
    if (!CALLED.has(thing.kind) || family(ref.language) !== family(thing.language)) return false
    const parts = partsOf(ref.name)
    if (parts.length < 2) return ref.isOn || (thing.kind === 'function' && !foreign(ref.file).has(ref.name))
    if (OWN.has(parts[0])) return thing.kind !== 'function' || parts.length > 2
    return !foreign(ref.file).has(parts[0])
  }

  return {
    /** Calls that may be of one of `things`: the nearest file first, tests last. */
    to(things) {
      const called = things.filter(thing => CALLED.has(thing.kind))
      const own = new Set(called.map(thing => thing.id))
      const near = file => Math.max(...called.map(thing => shared(file, thing.filePath)))
      return [...new Set(called.map(thing => thing.name))]
        .flatMap(name => refsNamed.all(name))
        .filter(ref => !own.has(ref.source) && called.some(thing => fits(ref, thing)))
        .map(ref => ({ ...ref, near: near(ref.file) }))
        .sort((a, b) => Number(isTest(a.file)) - Number(isTest(b.file)) || b.near - a.near || (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line))
    },
    /** Calls that code makes without a link, with what in this repository they may be of. */
    from(ids) {
      const seen = new Set()
      return ids.flatMap(id => refsFrom.all(id)).flatMap(ref => {
        const key = `${ref.file}\0${ref.name}`
        if (seen.has(key)) return []
        const may = nodesNamed.all(ref.tail).filter(thing => fits(ref, thing)).sort((a, b) => shared(ref.file, b.filePath) - shared(ref.file, a.filePath) || (a.filePath < b.filePath ? -1 : 1))
        if (may.length === 0 || may.length > COMMON_THINGS) return []
        seen.add(key)
        return [{ ...ref, may }]
      })
    },
    nodeOf: id => nodeOf.get(id) ?? null,
  }
}

/** The call as the code has it, as far as the engine kept it. */
const written = ref => `${ref.isOn && partsOf(ref.name).length < 2 ? '….' : ''}${ref.name.replace(/\s+/g, ' ').slice(0, 120)}`

/** The callers that may be missing, in the shape of the engine's lists; '' when there are none. */
function toText(calls, name, things, { risk }) {
  const found = calls.to(things)
  if (found.length === 0) return ''
  const common = found.length > COMMON_CALLS
  const listed = common ? LISTED_OF_COMMON : LISTED
  const rows = found.slice(0, listed).map(ref => {
    const from = calls.nodeOf(ref.source)
    return `- ${from && from.kind !== 'file' ? `${from.name} (${from.kind}) - ` : ''}${ref.file}:${ref.line} — \`${written(ref)}\``
  })
  const many = found.length > listed ? `\n\n> The ${listed} nearest of ${found.length}. Search the code for \`${name}(\` for the others.` : ''
  return `**${found.length === 1 ? '1 more call that may be' : `${found.length} more calls that may be`} of ${name}**\n\nThe code calls ${name} there on something whose type it does not say, so the graph has no link${risk ? ', and the risk and the numbers above do not count them' : ''}. ${common ? `Many things have a ${name}, so most of these calls may be of something else: search for the one you mean before you say that nothing uses it.` : `Read them before you say what uses ${name}, or that nothing does.`}\n\n${rows.join('\n')}${many}`
}

/** What code calls without a link and this repository may have; '' when there is nothing. */
function fromText(calls, name, things) {
  const found = calls.from(things.map(thing => thing.id))
  if (found.length === 0) return ''
  const rows = found.slice(0, LISTED).map(({ may, ...ref }) => {
    const places = may.slice(0, NAMED).map(thing => `${thing.filePath}:${thing.startLine}`).join(', ')
    return `- \`${written(ref)}\` - ${ref.file}:${ref.line} — may be ${places}${may.length > NAMED ? ` or ${may.length - NAMED} more` : ''}`
  })
  const many = found.length > LISTED ? `\n\n> The first ${LISTED} of ${found.length}.` : ''
  return `**${found.length === 1 ? '1 more call' : `${found.length} more calls`} of ${name} without a link**\n\nThe code does not say the type of what it calls them on. Read the code to know which one it is.\n\n${rows.join('\n')}${many}`
}

module.exports = { openCalls, toText, fromText }

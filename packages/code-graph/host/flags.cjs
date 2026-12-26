/**
 * Where the code reads feature flags (DBR-5), as data. `host.cjs serve` answers its tool `flags` from here.
 *
 * A read is a place that names a flag of the list: its name between quotes, a Ruby symbol, a member of something called
 * like flags (`flags.newPricing`), or a constant that holds the name. A short function that only answers one flag
 * (`isNewPricingOn`) is a wrapper: the places that call it are the reads then, by the links of the graph.
 *
 * The functions that are asked for these names, and those that are called like it (`isFeatureEnabled`), are looked at in the
 * whole repository: a name that the list does not have is answered as `unknown`, and one that is put together while the
 * code runs (`'pricing-' + country`) as `unresolved`, with its fixed parts. Nothing is guessed from such a name.
 *
 * Source is read from the reader's folder, within bounds (`cut`). Names, files and lines only, never source. `hidden` are
 * positions in the graph's list of files, as in `uses.cjs`.
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { isTest, reader, short } = require('./uses.cjs')

const MAX_NAMES = 2_000
const MAX_FILES = 50_000
const MAX_FILE_BYTES = 1024 * 1024
const MAX_MS = 9_000
const MAX_LINE_CHARS = 4_000
const MAX_CONSTANTS = 100_000
/** Places of one flag, of an unknown name, and lines of the two reports. */
const MAX_AT = 20
const MAX_UNKNOWN_AT = 3
const MAX_REPORTED = 100
const MAX_READERS = 20
/** A function that is asked for more than so many other names for each flag of the list is one for everything. */
const GENERAL = 3
/** A function that only answers a flag is this short, and called by others through at most so many like it. */
const WRAPPER_LINES = 8
const WRAPPER_STEPS = 3
/** Places where a method is asked for flags of the list, at which the graph is asked which method that is. */
const MAX_METHOD_AT = 20

/** Files that hold settings and texts, not code: a name in one is no read. */
const DATA = new Set(['json', 'json5', 'jsonc', 'yaml', 'yml', 'toml', 'properties', 'ini', 'env', 'conf', 'cfg', 'xml', 'csv', 'tsv', 'md', 'mdx', 'txt', 'lock', 'resx', 'po', 'arb', 'svg'])
const HASH = new Set(['py', 'rb', 'sh', 'bash', 'pl', 'pm', 'r', 'ex', 'exs', 'php', 'ps1', 'jl', 'tcl', 'rake', 'erb'])
/** Languages with symbols: `:new_pricing`. */
const RUBY = new Set(['rb', 'rake', 'erb', 'ex', 'exs'])
const DASHES = new Set(['sql', 'pks', 'pkb', 'plsql', 'pkg', 'prc', 'fnc', 'trg', 'vw', 'ddl', 'dml', 'pls', 'tps', 'tpb', 'lua', 'hs', 'elm'])
const extensionOf = file => /\.([A-Za-z0-9]+)$/.exec(file)?.[1].toLowerCase() ?? ''

/** A dump of a database: rows, and no code that somebody wrote. */
const DUMP = /\bINSERT\s+INTO\s|^COPY\s.+\sFROM\s+stdin;|\bdatabase dump\b|\bMySQL dump\b/im
/** Whether a large file holds data alone, or what a tool made smaller, so that nothing in it is a read of this repository. */
function isData(file) {
  const extension = extensionOf(file)
  if (DATA.has(extension) || /\.min\.[a-z]+$/i.test(file)) return true
  if (extension !== 'sql') return false
  const head = Buffer.alloc(64 * 1024)
  const open = fs.openSync(file, 'r')
  try { return DUMP.test(head.toString('utf8', 0, fs.readSync(open, head, 0, head.length, 0))) } finally { fs.closeSync(open) }
}

const wordsOf = name => name.replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2').replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
const capital = word => word.charAt(0).toUpperCase() + word.slice(1)

/** What asks for flags is called like this. */
const ABOUT = new Set(['flag', 'flags', 'feature', 'features', 'featureflag', 'featureflags', 'toggle', 'toggles', 'variation', 'variations', 'treatment', 'treatments', 'gate', 'gates', 'experiment', 'experiments', 'unleash', 'launchdarkly', 'ld', 'flipper', 'rollout', 'rollouts', 'growthbook', 'optimizely', 'configcat', 'flagsmith', 'split', 'statsig'])
const isAbout = text => wordsOf(text).some(word => ABOUT.has(word))
/** Said by many functions that have nothing to do with flags: such a one is meant only together with what it is called on. */
const COMMON = new Set(['get', 'has', 'is', 'on', 'enabled', 'isenabled', 'ison', 'isactive', 'active', 'value', 'getvalue', 'boolvalue', 'stringvalue', 'includes', 'contains', 'equals', 'find', 'check', 'test', 'lookup', 'fetch', 'read', 'load', 'of', 'valueof', 'eval', 'evaluate', 'allows'])
/** Of these, what says of one thing whether it is on: whoever is asked for a flag by it is asked for a flag each time. */
const IS_ON = new Set(['enabled', 'isenabled', 'ison', 'isactive', 'active'])
/** Asks whether a list holds something. A list called `flags` is as often the marks of a record: it counts once it is asked for a flag of the list. */
const HOLDS = new Set(['includes', 'contains', 'has', 'find', 'test', 'equals'])
const isMarks = owner => wordsOf(owner).every(word => !ABOUT.has(word) || word === 'flag' || word === 'flags')
/** What a program is set up with: `process.env.NEW_PRICING`, `config.newPricing`. A member of it counts when it is called as the flag is, by at least two words. */
const SETUP = new Set(['env', 'environ', 'environment', 'config', 'configuration', 'conf', 'cfg', 'settings', 'options'])
const isSetup = text => wordsOf(text).some(word => SETUP.has(word))
/** Never asks for a flag. */
const NEVER = new Set(['if', 'while', 'for', 'switch', 'return', 'function', 'catch', 'and', 'or', 'not', 'in', 'when', 'elsif', 'elseif', 'log', 'info', 'warn', 'error', 'debug', 'trace', 'print', 'println', 'printf', 'push', 'add', 'append', 'set', 'put', 'setitem', 'delete', 'remove', 'expect', 'it', 'describe', 'require', 'import', 'assert', 'assertequals', 'tostring', 'indexof', 'concat', 'format', 'sprintf', 'join', 'replace', 'split', 'new'])
/** The first words of what changes a flag, or makes one. */
const CHANGES = new Set(['set', 'create', 'add', 'register', 'delete', 'remove', 'toggle', 'update', 'save', 'enable', 'disable', 'define', 'override', 'mock', 'stub', 'parse', 'on', 'with', 'log', 'track', 'render', 'open', 'close', 'reset', 'clear'])
/** Changes a flag, or only says its name: `flags.set('new-pricing', true)`, `console.log('new-pricing')`. */
const SETS = new Set(['set', 'create', 'add', 'register', 'delete', 'remove', 'toggle', 'update', 'enable', 'disable', 'define', 'override', 'mock', 'stub'])
const SAYS = new Set(['log', 'info', 'warn', 'warning', 'error', 'debug', 'trace', 'print', 'println', 'printf', 'puts', 'track'])
/** Words beside `flag` or `feature` in the name of a function that asks for one. */
const ASKS = new Set(['is', 'has', 'are', 'use', 'get', 'check', 'eval', 'evaluate', 'enabled', 'on', 'active', 'value', 'state', 'bool', 'boolean', 'string', 'number', 'int', 'json', 'detail', 'variation', 'treatment', 'gate'])
/** Constants that say nothing by their name: the place that sets one is the read. */
const PLAIN = new Set(['flag', 'flags', 'name', 'key', 'id', 'feature', 'toggle', 'value', 'label', 'default', 'type', 'flagkey', 'flagname', 'featurename', 'featurekey', 'flagid', 'featureflag', 'code', 'title', 'text', 'data', 'slug'])

/** Comments of a file as spaces, lines kept. Quotes are followed within a line, so that `'https://'` stays. */
function withoutComments(text, extension) {
  const hash = HASH.has(extension)
  const dashes = DASHES.has(extension)
  const slashes = !hash || extension === 'php'
  let block = null
  return text.split('\n').map(line => {
    if (line.length > MAX_LINE_CHARS) return ''
    if (extension === 'cbl' || extension === 'cob' || extension === 'cpy') return line[6] === '*' ? '' : line
    let out = ''
    let quote = null
    for (let at = 0; at < line.length;) {
      if (block) {
        const end = line.indexOf(block, at)
        if (end < 0) return out
        at = end + block.length
        block = null
        out += ' '
        continue
      }
      const char = line[at]
      if (quote) {
        out += char
        if (char === '\\' && at + 1 < line.length) out += line[++at]
        else if (char === quote) quote = null
        at++
        continue
      }
      if (extension === 'py' && /^(?:"""|''')/.test(line.slice(at, at + 3)) && out.trim() === '') { block = line.slice(at, at + 3); at += 3; continue }
      if ((slashes && line.startsWith('//', at)) || (hash && char === '#' && line[at + 1] !== '{') || (dashes && line.startsWith('--', at))) break
      if (!hash && line.startsWith('/*', at)) { block = '*/'; at += 2; continue }
      if (line.startsWith('<!--', at)) { block = '-->'; at += 4; continue }
      if (char === '"' || char === '`' || (char === "'" && !/[\p{L}\p{N}]/u.test(line[at - 1] ?? ''))) quote = char
      out += char
      at++
    }
    return out
  })
}

const QUOTED = /(["'`])((?:\\.|(?!\1)[^\\\n]){1,200})\1/g
const SYMBOL = /(?<![\w:]):([a-zA-Z_]\w*)/g
/** `flags.newPricing`, `useFlags().newPricing`, `Features::NEW_PRICING`; of `process.env.BETA` both links. */
const MEMBER = /([\p{L}_$][\w$]*)(?:\(\))?(?:\?\.|\.|::|->)(?=([\p{L}_$][\w$]*))/gu
/** `const { newPricing, beta: isBeta } = useFlags()`. */
const TAKEN = /\{([^{}]{1,500})\}\s*=\s*(?:await\s+)?((?:[\p{L}_$][\w$]*(?:\?\.|\.))*[\p{L}_$][\w$]*)/gu
/** `Flipper.enabled? :new_pricing`, which Ruby takes without brackets. */
const BARE_CALL = /([\p{L}_$][\w$]*(?:(?:\.|::)[\p{L}_$][\w$]*)*\?)\s+(?=[:"'][^\s:])/gu
const CALL = /([\p{L}_$][\w$]*(?:\(\))?(?:(?:\?\.|\.|::|->)[\p{L}_$][\w$]*)*[?!]?)\s*\(/gu
const DECLARED = /(?:^|[^\w$.])([\p{L}_$][\w$]{1,99})\s*(?::\s*[\w$<>.|[\] ]{1,60})?\s*(=|:|=>)\s*(["'`])([\w.\-:/]{2,200})\3/gu

/** Said at the top of a file that a tool wrote. */
const GENERATED = /\b(?:code generated|generated by|auto-?generated|do not edit)\b|@generated\b/i
const isGenerated = (file, text) => /(?:\.pb\.\w+|_pb2?(?:_grpc)?\.\w+)$/i.test(file) || GENERATED.test(text.slice(0, 1_000))
/** `Boolean(value)` of JavaScript turns a value into another kind. Go's `client.Boolean(ctx, "new-pricing")` asks for a flag. */
const CAST = /^(?:(?:globalThis|window)\.)?(?:Boolean|String|Number)$/
const SCRIPT = new Set(['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts', 'vue', 'svelte', 'astro'])

const lastOf = callee => callee.replace(/\(\)/g, '').split(/\?\.|\.|::|->/).pop()
const ownerOf = callee => callee.slice(0, callee.length - lastOf(callee).length)
/** What a call is made on, after what is called like flags: `flags.NewPricing.Value(ctx)` → `NewPricing`. */
const membersOf = callee => {
  const parts = ownerOf(callee).replace(/\(\)/g, '').split(/\?\.|\.|::|->/).filter(Boolean)
  const from = parts.findIndex(isAbout)
  return from < 0 ? [] : parts.slice(from + 1)
}

/** More than one flag. */
const LISTS = /^(?:flags|features|featureflags|toggles|treatments|experiments|variations|gates|rollouts)$/
/** The arguments that a program was started with: `args.get_flag("verbose")`, and in Go `flag.Lookup("v")` or `cmd.Flags().Lookup("v")`. */
const ARGUMENTS = new Set(['arg', 'args', 'argv', 'argument', 'arguments', 'matches', 'argparse', 'commandline', 'cmdline'])
const isArguments = (owner, extension) =>
  wordsOf(owner).some(word => ARGUMENTS.has(word)) || (extension === 'go' && /^p?flags?\.$|(?:^|\.)(?:[A-Z]\w*)?Flags\(\)\.$/.test(owner))
/** Go: a function that looks into the arguments of the program itself, by its package `flag`. */
const LOOKS_INTO_ARGUMENTS = /(?<![\w.])p?flag\.(?:Visit|VisitAll|Lookup|CommandLine)\b/

/** Whether a function that is called like this asks for a flag, whatever it is asked for. */
function asksByName(callee, extension) {
  const last = lastOf(callee)
  const owner = ownerOf(callee)
  const words = wordsOf(last)
  if (words.length === 0 || NEVER.has(words.join('')) || CHANGES.has(words[0])) return false
  if (isArguments(owner, extension)) return false
  // `getEnabledFeatures(request, 'acme')` answers all of them: what it is given is whose they are, and no name of one
  if (words[0] === 'get' && LISTS.test(words.at(-1))) return false
  if (COMMON.has(words.join(''))) return isAbout(owner) && !(HOLDS.has(words.join('')) && isMarks(owner))
  return words.length > 1 && words.some(word => ABOUT.has(word)) && words.every(word => ABOUT.has(word) || ASKS.has(word))
}

/** Whether a place that hands a flag's name to this is no read of the flag. */
const isNoRead = callee => {
  if (!callee) return false
  const words = wordsOf(lastOf(callee))
  return words.length > 0 && (SAYS.has(words[0]) || (SETS.has(words[0]) && isAbout(callee)))
}

/** The parts of a call between its brackets, at `from`; null when they do not end within what is given. */
function argumentsAt(text, from) {
  const parts = []
  let depth = 0
  let quote = null
  let start = from
  for (let at = from; at < text.length; at++) {
    const char = text[at]
    if (quote) {
      if (char === '\\') at++
      else if (char === quote) quote = null
      continue
    }
    if (char === '"' || char === "'" || char === '`') quote = char
    else if (char === '(' || char === '[' || char === '{') depth++
    else if (char === ')' || char === ']' || char === '}') {
      if (depth === 0) {
        const last = text.slice(start, at).trim()
        return { parts: last === '' && parts.length === 0 ? [] : [...parts, last], end: at }
      }
      depth--
    } else if (char === ',' && depth === 0) {
      parts.push(text.slice(start, at).trim())
      start = at + 1
    }
  }
  return null
}

const GAP = '…'
/** What a name that is put together has for certain: `pricing-…`; null for an expression that puts none together. */
function patternOf(expression) {
  const text = expression.trim()
  const formatted = /^(?:[\w$.]+\.)?(?:format|sprintf|String\.format)\(\s*[fF]?(["'`])((?:\\.|(?!\1).)*)\1/.exec(text) ?? /^(["'])((?:\\.|(?!\1).)*)\1(?:\.format\(|\s*%\s*[\w$(])/.exec(text)
  let out
  if (formatted) out = formatted[2].replace(/%\d*\$?[a-z]|\{[^{}]*\}/gi, GAP)
  else if (/^[$fF]?(["'`])(?:\\.|(?!\1).)*\1$/.test(text)) {
    out = text.replace(/^[$fF]?["'`]|["'`]$/g, '')
    const inside = text.startsWith('`') || text.startsWith('"') ? /\$\{[^{}]*\}|#\{[^{}]*\}|\$[A-Za-z_]\w*/g : null
    if (inside) out = out.replace(inside, GAP)
    if (/^[$fF]["']/.test(text)) out = out.replace(/\{[^{}]*\}/g, GAP)
    if (!out.includes(GAP)) return null
  } else {
    if (!/["'`]\s*(?:\+|\.\.?|&|\|\||<>)|(?:\+|\.\.?|&|\|\||<>)\s*["'`]/.test(text) || /^[\w$.]+\s*\(/.test(text) && !/\)\s*(?:\+|\.\.?|&|\|\|)/.test(text)) return null
    const parts = []
    let at = 0
    for (const found of text.matchAll(QUOTED)) {
      if (text.slice(at, found.index).replace(/[\s+.&|<>()]/g, '') !== '') parts.push(GAP)
      parts.push(found[2].replace(/\$\{[^{}]*\}/g, GAP))
      at = found.index + found[0].length
    }
    if (text.slice(at).replace(/[\s+.&|<>()]/g, '') !== '') parts.push(GAP)
    out = parts.join('')
  }
  out = out.replace(/…+/g, GAP)
  return out.includes(GAP) ? out : null
}
/** Beside a string: it is put together with something else. */
const JOINED_BEFORE = /(?:\+|\.\.|&|\|\|)\s*$/
const JOINED_AFTER = /^\s*(?:\+|\.\.|&|\|\|)/
const SEPARATORS = /^[.\-_:/]+|[.\-_:/]+$/g
/** The certain ends of a name that code may put together: at least two of its words, and not all: `ha-tracker.enable` of `distributor.ha-tracker.enable`. */
function endsOf(name) {
  const tails = []
  const heads = []
  for (const found of name.matchAll(/[.\-_:/]+/g)) {
    const tail = name.slice(found.index + found[0].length)
    const head = name.slice(0, found.index)
    if (wordsOf(tail).length > 1) tails.push(tail)
    if (wordsOf(head).length > 1) heads.push(head)
  }
  return { tails, heads }
}
const fits = pattern => {
  const parts = pattern.split(GAP)
  // a name of which nothing is certain fits every flag, and says nothing of one
  if (parts.join('').replace(/[^\p{L}\p{N}]/gu, '').length < 2) return () => false
  const test = new RegExp(`^${parts.map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+')}$`)
  return name => test.test(name)
}

function flagsOf(entry, view, args) {
  const { graph, db, hiddenFiles } = reader(entry, view, args.hidden)
  const names = [...new Set((Array.isArray(args.names) ? args.names : []).filter(name => typeof name === 'string' && name !== ''))].slice(0, MAX_NAMES)
  const known = new Set(names)
  const until = Date.now() + (Number(args.maxMs) || MAX_MS)
  let cut = Array.isArray(args.names) && new Set(args.names).size > names.length
  const root = (() => { try { return fs.realpathSync(view) } catch { return null } })()

  /** `newPricing`, `new_pricing`, `NEW_PRICING`, `NewPricing` → the flag; null when it is written like two of them. */
  const written = new Map()
  for (const name of names) {
    const words = wordsOf(name)
    if (words.length === 0) continue
    for (const form of new Set([name, words.map((word, at) => (at === 0 ? word : capital(word))).join(''), words.map(capital).join(''), words.join('_'), words.join('_').toUpperCase()])) {
      written.set(form, written.has(form) && written.get(form) !== name ? null : name)
    }
  }
  /** The flag that a member of something about flags stands for: also `isNewPricingEnabled`. */
  const memberFlag = member => written.get(member) ?? written.get(member.replace(/^(?:is|has)_?(?=\p{Lu}|\p{Ll}.*_)/u, '').replace(/_?(?:enabled|active|on)$/i, '').replace(/^\p{Lu}(?=\p{Ll})/u, char => char.toLowerCase())) ?? null
  /** The flag of exactly this name: beside flags a setup holds everything else, so nothing is taken off or added here. */
  const setupFlag = member => (wordsOf(member).length > 1 ? written.get(member) ?? null : null)

  const files = graph.getFiles().filter(file => !hiddenFiles.has(file.path)).map(file => file.path)
  if (files.length > MAX_FILES) cut = true
  const codeFiles = []
  const textOf = file => {
    if (Date.now() > until) { cut = true; return null }
    try {
      const at = fs.realpathSync(path.join(root, file))
      if (path.relative(root, at).startsWith('..')) return null
      if (fs.statSync(at).size > MAX_FILE_BYTES) { if (!isData(at)) cut = true; return null }
      return fs.readFileSync(at, 'utf8')
    } catch {
      return null // gone since the graph was built
    }
  }

  /** flag → its places in code, by `file:line`. */
  const places = new Map(names.map(name => [name, new Map()]))
  const elsewhere = new Map()
  /** The ends of a name, and the places where code puts one of them together with something else: `prefix + "ha-tracker.enable"`. */
  const tails = new Map()
  const heads = new Map()
  for (const name of names) {
    const ends = endsOf(name)
    for (const tail of ends.tails) tails.set(tail, [...(tails.get(tail) ?? []), name])
    for (const head of ends.heads) heads.set(head, [...(heads.get(head) ?? []), name])
  }
  const joined = new Map()
  const findJoined = (file, text, extension) => {
    let lines = null
    for (const found of text.matchAll(QUOTED)) {
      const end = found[2].replace(SEPARATORS, '')
      const after = found.index + found[0].length
      const flags = [
        ...(tails.has(end) && JOINED_BEFORE.test(text.slice(Math.max(0, found.index - 20), found.index)) ? tails.get(end) : []),
        ...(heads.has(end) && JOINED_AFTER.test(text.slice(after, after + 20)) ? heads.get(end) : []),
      ]
      if (flags.length === 0) continue
      lines ??= withoutComments(text, extension)
      const line = text.slice(0, found.index).split('\n').length
      if (lines[line - 1].includes(found[0])) for (const flag of flags) joined.set(flag, (joined.get(flag) ?? new Set()).add(`${file}\0${line}`))
    }
  }
  /** The constants that hold one word: name → { value, file, member } of each. */
  const constants = new Map()
  let constantsHeld = 0
  /** callee → the flags of the list that it was asked for, and where. */
  const asked = new Map()
  const askedAt = new Map()
  const addPlace = (flag, file, line, through) => {
    const held = places.get(flag)
    const key = `${file}\0${line}`
    if (!held.has(key)) held.set(key, { file, line, through })
  }

  /** The function that the text ends in the brackets of: `flags.isEnabled(user, ` → `flags.isEnabled`. */
  const calleeOf = before => {
    let depth = 0
    for (let at = before.length - 1; at >= 0; at--) {
      if (before[at] === ')') depth++
      else if (before[at] === '(' && depth-- === 0) return /([\p{L}_$][\w$]*(?:\(\))?(?:(?:\?\.|\.|::|->)[\p{L}_$][\w$]*)*[?!]?)\s*$/u.exec(before.slice(0, at))?.[1] ?? null
      else if (before[at] === ';') return null
    }
    // `Flipper.enabled? :new_pricing`
    return /([\p{L}_$][\w$]*(?:\.[\p{L}_$][\w$]*)*\?)\s+$/u.exec(before)?.[1] ?? null
  }
  /** A test says little of what asks for flags: `when(config.isEnabled(eq("new-pricing"), anyBoolean()))` hands the name to `eq`. */
  const askedFor = (callee, flag, inTest, file, line) => {
    if (inTest || !callee || NEVER.has(lastOf(callee).toLowerCase())) return
    asked.set(callee, (asked.get(callee) ?? new Set()).add(flag))
    const at = askedAt.get(callee) ?? []
    if (at.length < MAX_METHOD_AT) askedAt.set(callee, [...at, { file, line }])
  }

  const functionsOf = db.prepare("SELECT name, start_line AS start, end_line AS end FROM nodes WHERE file_path = ? AND kind IN ('function', 'method')")
  /** Go: functions called like `getFlagValue` that look into the arguments of the program, and those beside them that ask one of these. Name → folders. */
  const argumentReaders = new Map()
  const findArgumentReaders = (file, lines) => {
    const own = functionsOf.all(file).filter(one => isMarks(one.name)).map(one => ({ name: one.name, body: lines.slice(one.start, one.end).join('\n') }))
    const found = new Set()
    for (let before = -1; before !== found.size;) {
      before = found.size
      for (const { name, body } of own) if (LOOKS_INTO_ARGUMENTS.test(body) || [...found].some(other => new RegExp(`(?<![\\w.])${other}\\(`).test(body))) found.add(name)
    }
    for (const name of found) argumentReaders.set(name, (argumentReaders.get(name) ?? new Set()).add(path.posix.dirname(file)))
  }

  // ---------------------------------------------------------------------------------------------------------------
  // The names of the list, and the constants

  for (const file of files.slice(0, MAX_FILES)) {
    const text = root === null ? null : textOf(file)
    if (text === null) continue
    const extension = extensionOf(file)
    if (DATA.has(extension)) {
      if (elsewhere.size === names.length) continue
      text.split('\n').forEach((line, at) => {
        if (line.length > MAX_LINE_CHARS) return
        for (const [word] of line.matchAll(/[\p{L}\p{N}_][\p{L}\p{N}_.\-/]*/gu)) if (known.has(word) && !elsewhere.has(word)) elsewhere.set(word, { file, line: at + 1 })
      })
      continue
    }
    codeFiles.push(file)
    const inTest = isTest(file)
    if (tails.size + heads.size > 0 && !inTest) findJoined(file, text, extension)
    const ruby = RUBY.has(extension)
    let named = false
    for (const found of text.matchAll(QUOTED)) if (known.has(found[2])) { named = true; break }
    if (!named && /env|conf|cfg|settings|options/i.test(text)) {
      for (const [word] of text.matchAll(/(?<=[.>:{,]\s*)[\p{L}_$][\w$]*/gu)) if (written.has(word) && setupFlag(word)) { named = true; break }
    }
    const spoken = named || /flag|feature|toggle|experiment/i.test(text) || (ruby && [...text.matchAll(SYMBOL)].some(found => written.get(found[1])))
    // A constant may stand in a file that says nothing of flags
    const holds = spoken || /[A-Z][A-Z0-9_]{2,}\s*(?::[^=\n]{1,60})?=\s*["'`]/.test(text)
    if (!holds) continue
    const lines = withoutComments(text, extension)
    if (extension === 'go' && LOOKS_INTO_ARGUMENTS.test(text)) findArgumentReaders(file, lines)
    lines.forEach((line, index) => {
      if (line.trim() === '') return
      const at = index + 1
      const declared = new Map()
      for (const found of line.matchAll(DECLARED)) {
        const [, name, sign, , value] = found
        if (PLAIN.has(name.toLowerCase().replace(/_/g, '')) || /^\s*</.test(line)) continue
        declared.set(value, name)
        if (constantsHeld >= MAX_CONSTANTS) continue
        constantsHeld++
        constants.set(name, [...(constants.get(name) ?? []), { value, file, line: at, member: sign === ':', test: inTest }])
      }
      // `NEW_PRICING("new-pricing")` of an enumeration
      const listed = /^\s*([A-Z][A-Z0-9_]{1,99})\s*\(\s*(["'])([\w.\-:/]{2,200})\2/.exec(line)
      if (listed) {
        declared.set(listed[3], listed[1])
        constants.set(listed[1], [...(constants.get(listed[1]) ?? []), { value: listed[3], file, line: at, member: false, test: inTest }])
      }
      if (!spoken) return
      const before = () => `${lines[index - 2] ?? ''}\n${lines[index - 1] ?? ''}\n`
      for (const found of line.matchAll(QUOTED)) {
        const flag = found[2]
        if (!known.has(flag)) continue
        const callee = declared.has(flag) ? null : calleeOf(before() + line.slice(0, found.index))
        if (declared.has(flag) || isNoRead(callee)) {
          if (!elsewhere.has(flag)) elsewhere.set(flag, { file, line: at })
          continue
        }
        addPlace(flag, file, at, null)
        askedFor(callee, flag, inTest, file, at)
      }
      if (ruby) {
        for (const found of line.matchAll(SYMBOL)) {
          const flag = written.get(found[1])
          if (!flag) continue
          const callee = calleeOf(before() + line.slice(0, found.index))
          if (!callee || isNoRead(callee) || !(isAbout(callee) || asksByName(callee, extension))) continue
          addPlace(flag, file, at, null)
          askedFor(callee, flag, inTest, file, at)
        }
      }
      for (const found of line.matchAll(MEMBER)) {
        const flag = isAbout(found[1]) ? memberFlag(found[2]) : isSetup(found[1]) ? setupFlag(found[2]) : null
        // a constant of that name is followed by what it holds
        if (flag && !(constants.get(found[2]) ?? []).some(one => known.has(one.value) && (!one.test || inTest))) addPlace(flag, file, at, null)
      }
      for (const found of line.matchAll(TAKEN)) {
        const flagOf = isAbout(found[2]) ? memberFlag : isSetup(found[2]) ? setupFlag : null
        if (!flagOf) continue
        for (const part of found[1].split(',')) {
          const flag = flagOf(part.split(/[:=]/)[0].trim())
          if (flag) addPlace(flag, file, at, null)
        }
      }
    })
  }

  // ---------------------------------------------------------------------------------------------------------------
  // What asks for flags, and what else it is asked for

  /** `flags.get` when many things are called `get`, otherwise the function's own name. */
  const readerKey = callee => (COMMON.has(lastOf(callee).toLowerCase().replace(/[?!_]/g, '')) ? callee : lastOf(callee))
  const readers = new Map()
  for (const [callee, flags] of asked) {
    const key = readerKey(callee)
    readers.set(key, new Set([...(readers.get(key) ?? []), ...flags]))
  }
  for (const [key, flags] of readers) if (CHANGES.has(wordsOf(lastOf(key))[0]) || (!isAbout(key) && !/enabled/i.test(key) && flags.size < 2)) readers.delete(key)
  /** Go: whether the function that is meant here only answers an argument of the program: one of its own package, or of the package that is named. */
  const isArgumentOf = (callee, file) => {
    const all = argumentReaders.get(lastOf(callee))
    if (!all) return false
    const owner = /([\w$]+)\.$/.exec(ownerOf(callee))?.[1]
    return owner === undefined ? all.has(path.posix.dirname(file)) : [...all].some(folder => path.posix.basename(folder) === owner)
  }
  const asks = (callee, extension, file) => asksByName(callee, extension) && !(extension === 'go' && isArgumentOf(callee, file))
  const isReader = (callee, extension, file, line) => readers.has(readerKey(callee)) || asks(callee, extension, file) || sameMethod.has(`${file}\0${line}\0${lastOf(callee)}`)
  const askers = new Set(readers.keys())

  /**
   * What is called `isEnabled` is known by the object it is called on, for many things have one. The same method on an object
   * of another name (`dynamicConfig.isEnabled` beside `dynamicConfigService.isEnabled`) asks for flags as well: the graph says
   * which method each call means. Not so `get`, which one class has for flags and for everything else. File, line and name of
   * such a call → the reader whose method it is.
   */
  const sameMethod = new Map()
  const calledAt = db.prepare("SELECT DISTINCT t.id FROM nodes s JOIN edges e ON e.source = s.id JOIN nodes t ON t.id = e.target WHERE s.file_path = ? AND e.kind = 'calls' AND e.line = ? AND t.name = ? AND t.kind IN ('function', 'method')")
  for (const [callee, all] of askedAt) {
    const [key, name] = [readerKey(callee), lastOf(callee)]
    if (key === name || !readers.has(key) || !IS_ON.has(wordsOf(name).join(''))) continue
    // a call over several lines begins before the line with the flag's name
    const methods = new Set(all.flatMap(({ file, line }) => [line, line - 1, line - 2].map(at => calledAt.all(file, at, name)).find(found => found.length > 0) ?? []).map(({ id }) => id))
    if (methods.size === 0) continue
    const links = graph.getIncomingEdgesTo([...methods], ['calls'])
    const nodes = graph.getNodesByIds([...new Set(links.map(link => link.source))])
    for (const link of links) {
      const at = `${nodes.get(link.source)?.filePath}\0${link.line}\0${name}`
      if (link.line && !sameMethod.has(at)) sameMethod.set(at, key)
    }
  }

  /**
   * What a constant holds at this place: one of its own file first, else the only one of that name. What a test holds, also
   * the row that it expects (`{ resource_key: 'new-pricing' }`), is nothing that the code beside the tests reads.
   */
  const heldBy = (name, file, isMember) => {
    const inTest = isTest(file)
    const all = (constants.get(name) ?? []).filter(one => (!one.member || isMember) && (!one.test || inTest))
    const near = all.filter(one => one.file === file)
    const values = new Set((near.length > 0 ? near : all).map(one => one.value))
    return values.size === 1 ? [...values][0] : null
  }

  const functionAt = db.prepare("SELECT id, name, start_line AS start, end_line AS end FROM nodes WHERE file_path = ? AND kind IN ('function', 'method') AND start_line <= ? AND end_line >= ? ORDER BY end_line - start_line, start_line DESC LIMIT 1")
  const unknown = new Map()
  const unresolved = []
  /** What a function that is not called like it was asked for besides flags of the list; `SAME` before the reader whose method it is. */
  const SAME = 'same method as '
  const others = new Map()
  const wanted = new Set([...constants].filter(([, all]) => all.some(one => known.has(one.value))).map(([name]) => name))
  /** Functions that hand their own argument on to one that asks for flags: they ask for flags too. Name → those of that name. */
  const handing = new Map()
  /** Those whose name says enough by itself, and the lines that call one of the others, by the links of the graph. */
  const handingNames = new Set()
  const handingCalls = new Set()

  const lookAt = (file, onlyHanding) => {
    const text = textOf(file)
    if (text === null) return
    const extension = extensionOf(file)
    const test = isTest(file)
    const generated = isGenerated(file, text)
    if (!onlyHanding && ![...text.matchAll(/[\p{L}_$][\w$]*/gu)].some(([word]) => wanted.has(word) || askers.has(word) || isAbout(word) || COMMON.has(word.toLowerCase()))) return
    const lines = withoutComments(text, extension)
    let inImport = false
    lines.forEach((line, index) => {
      if (line.trim() === '') return
      const at = index + 1
      const imports = inImport || /^\s*(?:import|from|using|use|export\s*(?:\*|\{)|(?:const|var|let)\s*\{[^}]*\}\s*=\s*require)\b/.test(line) || /^\s*export\s*[*{]/.test(line)
      if (imports) inImport = /\{[^}]*$/.test(line) || (inImport && !line.includes('}'))
      if (imports) return
      if (!onlyHanding) {
        for (const found of line.matchAll(/[\p{L}_$][\w$]*/gu)) {
          if (!wanted.has(found[0])) continue
          const isMember = /(?:\.|::|->)$/.test(line.slice(0, found.index))
          const value = heldBy(found[0], file, isMember)
          if (value === null || !known.has(value) || constants.get(found[0]).some(one => one.file === file && one.line === at)) continue
          const callee = calleeOf(`${lines[index - 2] ?? ''}\n${lines[index - 1] ?? ''}\n${line.slice(0, found.index).replace(/[\w$.]+$/, '')}`)
          if (isNoRead(callee)) continue
          addPlace(value, file, at, found[0])
          askedFor(callee, value, test, file, at)
        }
      }
      if (test) return
      for (const found of [...line.matchAll(CALL), ...(RUBY.has(extension) ? line.matchAll(BARE_CALL) : [])]) {
        const callee = found[1]
        if (SCRIPT.has(extension) && CAST.test(callee)) continue
        if (onlyHanding ? !(handingNames.has(lastOf(callee)) || (handing.has(lastOf(callee)) && handingCalls.has(`${file}\0${at}`))) : !isReader(callee, extension, file, at)) continue
        const rest = [line.slice(found.index + found[0].length), ...lines.slice(at, at + 6)].join('\n').slice(0, 1_000)
        const read = found[0].endsWith('(') ? argumentsAt(rest, 0) : argumentsAt(`${rest.split('\n')[0].replace(/\s(?:\?|if|unless|do|then|and|or|&&|\|\|)\s.*$/, '')})`, 0)
        if (!read || read.parts.length === 0) continue
        const said = read.parts.slice(0, 3)
        const front = line.slice(0, found.index)
        const isCall = /(?:\b(?:if|while|elif|unless|when|return|and|or|not|await|yield)\b|[=(!&|?:,{[>])\s*$/.test(front)
        // `boolean isOn(String name) {`, `func (c Client) IsOn(`: the function itself
        if (/^\s*func\s*\([^)]*\)\s*$/.test(front) || /\b(?:function|def|fun|func|fn|sub|proc|procedure|boolean|bool|public|private|protected|static|override|interface|abstract)\s[\w<>[\]?\s]*$/.test(front) || (!isCall && !said.some(part => /["'`]/.test(part)) && /^\s*(?::[^=\n]{1,60})?\s*(?:\{|=>|:\s*$)/.test(rest.slice(read.end + 1)))) continue
        const literal = said.map(part => /^(["'`])([^"'`$#{}]*)\1$/.exec(part)?.[2] ?? /^:([a-zA-Z_]\w*)$/.exec(part)?.[1]).find(value => value !== undefined)
        const pattern = said.map(patternOf).find(value => value !== null)
        const report = value => {
          if (known.has(value) || written.get(value)) return
          if (!/^[\p{L}\p{N}][\p{L}\p{N}_.\-:/]{1,199}$/u.test(value)) return
          const key = readerKey(callee)
          // counted apart, so that `settings.get` beside `flags.get` says nothing against `flags.get`
          const counted = readers.has(key) ? key : `${SAME}${sameMethod.get(`${file}\0${at}\0${lastOf(callee)}`)}`
          if (!asks(callee, extension, file)) others.set(counted, (others.get(counted) ?? new Set()).add(value))
          const held = unknown.get(value) ?? new Map()
          held.set(`${file}\0${at}`, { file, line: at })
          unknown.set(value, held)
        }
        // what a tool wrote hands on whatever it is given: only a name with a certain part says something there
        const open = of => { if (of !== null || !generated) unresolved.push({ file, line: at, pattern: of, of: of === null ? membersOf(callee) : [] }) }
        if (pattern !== undefined && (literal === undefined || said.findIndex(part => patternOf(part) !== null) === 0)) { open(pattern); continue }
        if (literal !== undefined) { report(literal); continue }
        // a constant, a variable, or what the function around it was given
        // the context that Go hands to every call holds no name
        const names = said.filter(part => part !== 'ctx').flatMap(part => (/^[\p{L}_$][\w$]*(?:(?:\?\.|\.|::|->)[\p{L}_$][\w$]*)*$/u.test(part) ? [part] : []))
        const constant = names.map(name => ({ name, value: heldBy(lastOf(name), file, lastOf(name) !== name) })).find(one => one.value !== null)
        if (constant) { report(constant.value); continue }
        // `flags.NewPricing.Value(ctx)` asks the flag itself, whatever it is handed
        if (membersOf(callee).some(memberFlag)) continue
        const around = functionAt.get(file, at, at)
        const own = around && around.start < at ? lines.slice(around.start - 1, at).join('\n') : null
        const start = around ? lines.slice(around.start - 1, Math.min(around.end, around.start + 5)).join('\n') : ''
        // the first brackets of a method of Go hold what it belongs to
        const receiver = /^\s*func\s*\([^)]*\)/.exec(start)?.[0].length ?? 0
        const given = around ? argumentsAt(start, Math.max(0, start.indexOf('(', receiver) + 1))?.parts.join(',') ?? '' : ''
        if (names.some(name => new RegExp(`(?<![\\w$])${name.replace(/[$]/g, '\\$&')}(?![\\w$])`).test(given))) {
          if (around.end - around.start < WRAPPER_LINES && !onlyHanding) handing.set(around.name, (handing.get(around.name) ?? new Set()).add(around.id))
          continue
        }
        let built
        for (const name of own === null ? [] : names) {
          const set = [...own.matchAll(new RegExp(`(?<![\\w$.])${name.replace(/[$.]/g, '\\$&')}\\s*(?::[^=\\n]{1,60})?(?<![=!<>])=(?!=)\\s*([^\\n;]+)`, 'g'))].at(-1)?.[1]
          if (set === undefined) continue
          const value = /^(["'`])([^"'`$#{}]*)\1\s*;?$/.exec(set.trim())?.[2]
          built = value === undefined ? { pattern: patternOf(set.trim()) } : { value }
          break
        }
        if (built?.value !== undefined) report(built.value)
        // the name comes from somewhere else, such as a list: a call without any name asks for none
        else if (built || names.length > 0) open(built?.pattern ?? null)
      }
    })
  }
  for (const file of codeFiles) lookAt(file, false)
  // `config.lookup('db.host')`: what is asked for much more than flags answers everything, and says of none that it is one
  const general = [...others].filter(([key, names]) => names.size > GENERAL * (readers.get(key.replace(SAME, ''))?.size ?? 0)).map(([key]) => key)
  if (general.length > 0) {
    for (const key of general) { readers.delete(key); askers.delete(key) }
    for (const [at, key] of sameMethod) if (general.includes(key) || general.includes(`${SAME}${key}`)) sameMethod.delete(at)
    unknown.clear()
    unresolved.length = 0
    handing.clear()
    for (const file of codeFiles) lookAt(file, false)
  }
  for (const key of askers) handing.delete(key)
  // `Unit.of(name)` is not `Flag.of(name)`: a name that others have too is followed by its links only
  const declaredBy = db.prepare("SELECT count(*) AS count FROM nodes WHERE name = ? AND kind IN ('function', 'method')")
  for (const [name, ids] of handing) {
    if (isAbout(name) && declaredBy.get(name).count === ids.size) { handingNames.add(name); continue }
    const links = graph.getIncomingEdgesTo([...ids], ['calls'])
    const nodes = graph.getNodesByIds([...new Set(links.map(link => link.source))])
    for (const link of links) if (nodes.has(link.source) && link.line) handingCalls.add(`${nodes.get(link.source).filePath}\0${link.line}`)
  }
  if (handing.size > 0) for (const file of codeFiles) lookAt(file, true)

  // ---------------------------------------------------------------------------------------------------------------
  // Wrapper functions: who calls them reads the flag

  const sourceOf = new Map()
  const linesOf = file => {
    if (!sourceOf.has(file)) sourceOf.set(file, withoutComments(textOf(file) ?? '', extensionOf(file)))
    return sourceOf.get(file)
  }
  const isWrapper = (node, line) => {
    if (!node || node.end - node.start >= WRAPPER_LINES) return false
    const own = linesOf(node.file).slice(node.start - 1, node.end)
    const body = own.join('\n')
    if (/\b(?:if|else|switch|case|unless|when|match|for|while)\b|\?\s|\?$/m.test(body.replace(/\w\?\(/g, '('))) return false
    const said = own[line - node.start] ?? ''
    return /\breturn\b|=>|^\s*(?:end|\w+[^=]*=\s)|=\s/.test(said) || /\.(?:rb|rs|ex|exs|scala|kt)$/.test(node.file)
  }
  const callersOf = (id, name, step, met) => {
    const links = graph.getIncomingEdgesTo([id], ['calls'])
    const nodes = graph.getNodesByIds([...new Set(links.map(link => link.source))])
    return links.flatMap(link => {
      const node = nodes.get(link.source)
      if (!node || hiddenFiles.has(node.filePath) || met.has(node.id)) return []
      const line = link.line || node.startLine
      const place = { file: node.filePath, line, through: name }
      if (step >= WRAPPER_STEPS || !['function', 'method'].includes(node.kind) || !isWrapper({ file: node.filePath, start: node.startLine, end: node.endLine }, line)) return [place]
      const further = callersOf(node.id, node.name, step + 1, new Set([...met, node.id]))
      return further.length > 0 ? further : [place]
    })
  }
  for (const [flag, held] of places) {
    for (const [key, place] of [...held]) {
      const node = functionAt.get(place.file, place.line, place.line)
      if (!node || !isWrapper({ ...node, file: place.file }, place.line)) continue
      const callers = callersOf(node.id, node.name, 1, new Set([node.id]))
      if (callers.length === 0) continue
      held.delete(key)
      for (const caller of callers) addPlace(flag, caller.file, caller.line, caller.through)
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // The answer

  const inOrder = list => list.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line))
  const nameAt = ({ file, line }) => short(functionAt.get(file, line, line)?.name ?? path.posix.basename(file))
  const said = place => ({ name: nameAt(place), file: place.file, line: place.line })
  const patterns = unresolved.flatMap(one => (one.pattern === null ? [] : [{ fits: fits(one.pattern), place: `${one.file}\0${one.line}` }]))
  const strangers = [...unknown].sort((a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : 1))
  // `flags.BetaSearch.Value(ctx)` asks a flag that the list does not have, and that is said already
  const strange = new Set(strangers.map(([name]) => wordsOf(name).join('')))
  const isNamed = one => one.of.some(member => strange.has(wordsOf(member).join('')))
  const open = inOrder([...new Map(unresolved.filter(one => !isNamed(one)).map(one => [`${one.file}\0${one.line}`, one])).values()])
  return {
    flags: names.map(name => {
      const all = [...places.get(name).values()]
      const reads = inOrder(all.filter(place => !isTest(place.file)))
      return {
        name,
        reads: reads.length,
        at: reads.slice(0, MAX_AT).map(place => ({ ...said(place), through: place.through === null ? null : short(place.through) })),
        tests: all.length - reads.length,
        elsewhere: elsewhere.has(name) ? said(elsewhere.get(name)) : null,
        perhaps: new Set([...patterns.filter(one => one.fits(name)).map(one => one.place), ...(joined.get(name) ?? [])]).size,
      }
    }),
    unknown: strangers.slice(0, MAX_REPORTED).map(([name, held]) => ({ name: short(name), reads: held.size, at: inOrder([...held.values()]).slice(0, MAX_UNKNOWN_AT).map(said) })),
    unknownTotal: strangers.length,
    unresolved: open.slice(0, MAX_REPORTED).map(one => ({ ...said(one), pattern: one.pattern === null ? null : short(one.pattern) })),
    unresolvedTotal: open.length,
    readers: [...readers].sort((a, b) => b[1].size - a[1].size || (a[0] < b[0] ? -1 : 1)).slice(0, MAX_READERS).map(([key]) => short(key)),
    cut,
  }
}

module.exports = { flagsOf, patternOf, DATA, extensionOf, withoutComments }

/**
 * What uses a message, an enumeration, a service or a routine of a Protobuf file (#1123). Services in several languages
 * share such a file, and each works with code that a tool makes from it: Go has it in the repository (`orders.pb.go`),
 * Python and C++ mostly make it while they are built (`orders_pb2`, `orders.pb.h`), so no file here declares what their
 * code names. The engine links the Protobuf files with each other, and the Go code with the Go that was made.
 *
 * Two things are added here. The Go code made of a message is a second place where the message is declared, found by the
 * name that every such file gives itself (`File_shop_orders_proto`). And a file that brings in what is made of a Protobuf
 * file is read: its lines that name the message use it. Code that gets a message from somewhere and never writes its name
 * is not found by this.
 *
 * A name that two Protobuf files could have made (`orders_pb2` where `a/orders.proto` and `b/orders.proto` exist) is
 * neither's. Files are read within bounds; `cut` says when they were not enough.
 */
'use strict'

const THINGS = new Set(['struct', 'enum', 'enum_member', 'interface', 'method'])
const LANGUAGES = ['python', 'c', 'cpp', 'objc', 'typescript', 'tsx', 'javascript', 'jsx']
const MAX_IMPORTS = 50_000
const MAX_FILES = 2_000
const MAX_MS = 2_000
/** How many headers a file may get it through. */
const MAX_HEADERS = 4

/** What the import `text` brings in, as the paths of the Protobuf files it was made of, without their ending: `shop/orders`. */
function madeFrom(text) {
  const python = /^\s*(?:from|import)\s/.test(text) && /\w_pb2(?:_grpc)?\b/.test(text)
  if (python) {
    // from shop import orders_pb2, items_pb2 as items
    const folder = /^\s*from\s+([\w.]+)\s+import\b(.*)$/s.exec(text)
    const modules = folder && !/_pb2(?:_grpc)?$/.test(folder[1]) ? [...folder[2].matchAll(/\b(\w+_pb2(?:_grpc)?)\b/g)].map(found => `${folder[1]}.${found[1]}`) : [...text.replace(/\simport\s.*$/s, '').matchAll(/([\w.]+_pb2(?:_grpc)?)\b/g), ...(folder ? [] : text.matchAll(/([\w.]+_pb2(?:_grpc)?)\b/g))].map(found => found[1])
    return [...new Set(modules.map(name => name.replace(/_pb2(?:_grpc)?$/, '').replace(/^\.+/, '').replaceAll('.', '/')))]
  }
  // #include "shop/orders.grpc.pb.h" · import { Order } from './shop/orders_pb', orders_grpc_pb, orders_connect
  const found = /["<]([^">]+?)(?:\.grpc)?\.pb\.(?:h|hpp)[">]/.exec(text) ?? /["'`]([^"'`]+?)_(?:grpc_pb|pb_service|pb|connect|connectweb)(?:\.[cm]?[jt]s)?["'`]/.exec(text)
  return found ? [found[1].replace(/^(?:\.{1,2}\/)+/, '')] : []
}

const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** `order_line` as the Go of protoc writes it: `OrderLine`. */
const goName = text => text.replace(/(?:^|_)([a-z])/g, (_, letter) => letter.toUpperCase())
const lowerFirst = text => text.charAt(0).toLowerCase() + text.slice(1)

function messages({ graph, db, seen }, readLines) {
  /** The engine's id of a file says its path; the portable form has numbers (portable.cjs). */
  const idOfFile = graph.idOfFile ?? (file => `file:${file}`)
  const fileOfId = graph.fileOfId ?? (id => (id.startsWith('file:') ? id.slice('file:'.length) : null))
  const until = { at: 0 }
  let cut = false
  let known = null
  /** The Protobuf files of the project, by every end of their paths: `orders`, `shop/orders`. */
  const files = () => {
    if (known) return known
    const ends = new Map()
    const goEnds = new Map()
    const add = (map, key, file) => map.set(key, (map.get(key) ?? new Set()).add(file))
    const all = db.prepare("SELECT file_path AS file FROM nodes WHERE kind = 'file' AND language = 'protobuf'").all().map(row => row.file)
    for (const file of all) {
      const parts = file.replace(/\.proto$/, '').split('/')
      for (let at = 0; at < parts.length; at++) {
        const end = parts.slice(at).join('/')
        add(ends, end, file)
        add(goEnds, `File_${`${end}.proto`.replace(/[^\p{L}\p{N}]/gu, '_')}`, file)
      }
    }
    known = { all: new Set(all), ends, goEnds }
    return known
  }
  /** The one file that `path` says, whole or from any folder above or below; null for none and for several. */
  const fileOf = path => {
    const { all, ends } = files()
    if (all.has(`${path}.proto`)) return `${path}.proto`
    const parts = path.split('/').filter(Boolean)
    for (let at = 0; at < parts.length; at++) {
      const found = ends.get(parts.slice(at).join('/'))
      if (found) return found.size === 1 ? [...found][0] : null
    }
    return null
  }

  let made = null
  /** The Go files made of each Protobuf file. */
  const goOf = file => {
    if (!made) {
      made = new Map()
      const { all, goEnds } = files()
      if (all.size > 0) {
        for (const row of db.prepare("SELECT name, file_path AS file FROM nodes WHERE language = 'go' AND kind = 'variable' AND name >= 'File_' AND name < 'File`'").all()) {
          const of = [...(goEnds.get(row.name) ?? [])]
          const whole = of.filter(one => `File_${one.replace(/[^\p{L}\p{N}]/gu, '_')}` === row.name)
          const from = of.length === 1 ? of[0] : whole.length === 1 ? whole[0] : null
          if (from) made.set(from, [...(made.get(from) ?? []), row.file, row.file.replace(/\.pb\.go$/, '_grpc.pb.go')])
        }
      }
    }
    return made.get(file) ?? []
  }

  let brought = null
  /** The files that bring in what is made of each Protobuf file, each with the lines that do. */
  const bringing = file => {
    if (!brought) {
      brought = new Map()
      const rows = files().all.size === 0 ? [] : db.prepare(`SELECT file_path AS file, name, signature, start_line AS start, end_line AS end FROM nodes
        WHERE kind = 'import' AND language IN (${LANGUAGES.map(() => '?').join(',')}) AND (signature LIKE '%\\_pb%' ESCAPE '\\' OR signature LIKE '%.pb.%' OR signature LIKE '%\\_connect%' ESCAPE '\\' OR name LIKE '%\\_pb%' ESCAPE '\\') ORDER BY file_path, start_line LIMIT ?`).all(...LANGUAGES, MAX_IMPORTS)
      for (const row of rows) {
        for (const path of madeFrom(row.signature || row.name)) {
          const from = fileOf(path)
          if (!from) continue
          const users = brought.get(from) ?? new Map()
          users.set(row.file, [...(users.get(row.file) ?? []), { start: row.start, end: Math.max(row.start, row.end) }])
          brought.set(from, users)
        }
      }
    }
    return brought.get(file) ?? new Map()
  }
  const reached = new Map()
  /** Those, and the C and C++ files that get it from a header of theirs: these have no line that says so. */
  const reaching = file => {
    if (!reached.has(file)) {
      const all = new Map(bringing(file))
      const isHeader = path => /\.(?:h|hh|hpp|hxx|h\+\+|inc|ipp|tpp)$/i.test(path)
      let headers = [...all.keys()].filter(isHeader)
      for (let step = 0; step < MAX_HEADERS && headers.length > 0 && all.size < MAX_FILES; step++) {
        const including = [...new Set(graph.getIncomingEdgesTo(headers.map(idOfFile), ['imports']).map(link => link.source))].map(fileOfId).filter(path => path !== null && !all.has(path))
        for (const path of including) all.set(path, [])
        headers = including.filter(isHeader)
      }
      reached.set(file, all)
    }
    return reached.get(file)
  }

  const isOne = node => node.language === 'protobuf' && THINGS.has(node.kind)
  const isFile = node => node.language === 'protobuf' && node.kind === 'file'
  /** The names from the outermost message to `node`: without the package. */
  const named = node => {
    const parts = node.qualifiedName.split('::')
    const inPackage = parts.length > 1 && db.prepare("SELECT 1 FROM nodes WHERE file_path = ? AND kind = 'namespace' AND name = ? LIMIT 1").get(node.filePath, parts[0])
    return inPackage ? parts.slice(1) : parts
  }
  /** The Go of `node`, a node of a Protobuf file. */
  const goNames = node => {
    const parts = named(node)
    const name = parts.map(goName).join('_')
    if (node.kind === 'struct') return [name]
    if (node.kind === 'interface') return [`${name}Client`, `${name}Server`, `New${name}Client`, `Register${name}Server`, `Unimplemented${name}Server`, `Unsafe${name}Server`, `${lowerFirst(name)}Client`]
    // A value goes by the message its enumeration is in, or else by the enumeration
    const outer = of => (of.length > 1 ? of.slice(0, -1) : of).map(goName).join('_')
    if (node.kind === 'enum') return [name, ...valuesOf(node).map(value => `${outer(parts)}_${value}`)]
    if (node.kind === 'enum_member') return [`${outer(parts.slice(0, -1))}_${parts.at(-1)}`]
    return []
  }
  const valuesOf = node => [...graph.getNodesByIds(graph.getOutgoingEdgesFrom([node.id], ['contains']).map(link => link.target)).values()].filter(one => one.kind === 'enum_member').map(one => one.name)

  /** The nodes that declare the same as `node` in the Go made of its file; of a whole file, those files. */
  const madeOf = node => {
    const inFiles = isOne(node) || isFile(node) ? goOf(node.filePath) : []
    if (inFiles.length === 0) return []
    if (node.kind === 'method') {
      const [service, name] = named(node).slice(-2).map(goName)
      const holders = new Set([`${service}Client`, `${service}Server`, `${lowerFirst(service)}Client`])
      const rows = db.prepare(`SELECT id FROM nodes WHERE file_path IN (${inFiles.map(() => '?').join(',')}) AND kind = 'method' AND name = ?`).all(...inFiles, name)
      return [...graph.getNodesByIds(rows.map(row => row.id)).values()].filter(one => seen(one) && holders.has(one.qualifiedName.split('::').at(-2)))
    }
    const names = isFile(node) ? null : goNames(node)
    if (names && names.length === 0) return []
    const of = db.prepare(`SELECT id FROM nodes WHERE file_path IN (${inFiles.map(() => '?').join(',')}) AND ${names ? `kind NOT IN ('field', 'method', 'import') AND name IN (${names.slice(0, 500).map(() => '?').join(',')})` : "kind = 'file'"}`)
    return [...graph.getNodesByIds(of.all(...inFiles, ...(names ?? []).slice(0, 500)).map(row => row.id)).values()].filter(seen)
  }

  /** How the code of other languages writes the name of `node`, or null: too common a word to look for. */
  const written = node => {
    const parts = named(node)
    const joined = of => of.map(escaped).join('(?:\\.|::|_)')
    const word = text => new RegExp(`(?<![\\w$])${text}(?![\\w$])`)
    if (node.kind === 'struct') return { word: word(joined(parts)) }
    // Python: OrdersStub, OrdersServicer. C++: Orders::Stub. The name alone says a service only in TypeScript
    const service = name => ({
      word: word(`(?:(?:add_)?${escaped(name)}(?:Stub|Servicer(?:_to_server)?|Client|Service)|${escaped(name)}(?=::))`),
      inScript: word(`${escaped(name)}(?:Client|Service|Handlers|Definition)?`),
    })
    if (node.kind === 'interface') return service(parts.at(-1))
    if (node.kind === 'method') {
      const name = parts.at(-1)
      const call = word(`(?:Async|PrepareAsync)?${escaped(name)}(?=\\s*\\()`)
      return { word: call, inScript: word(`(?:${escaped(name)}|${escaped(lowerFirst(name))})(?=\\s*\\()`), beside: service(parts.at(-2) ?? '') }
    }
    const values = node.kind === 'enum' ? valuesOf(node) : [parts.at(-1)]
    const enumeration = node.kind === 'enum' ? parts : parts.slice(0, -1)
    const outer = enumeration.slice(0, -1)
    const value = values.length > 0 ? `(?:\\.|::|_)(?:${values.map(escaped).join('|')})` : null
    const ways = [
      ...(node.kind === 'enum' ? [joined(enumeration)] : []),
      ...(value ? [`${joined(enumeration)}${value}`, ...(outer.length > 0 ? [`${joined(outer)}${value}`] : [])] : []),
    ]
    return ways.length > 0 ? { word: word(`(?:${ways.join('|')})`) } : null
  }

  const texts = new Map()
  const linesOf = file => {
    if (!texts.has(file)) {
      until.at ||= Date.now() + MAX_MS
      const read = texts.size >= MAX_FILES || Date.now() > until.at ? undefined : readLines(file)
      if (read === undefined) cut = true
      texts.set(file, read ?? null)
    }
    return texts.get(file)
  }
  const pieces = new Map()
  /** The code of `file` that can hold a line, the smallest first. */
  const piecesOf = file => {
    if (!pieces.has(file)) pieces.set(file, db.prepare("SELECT id, kind, start_line AS start, end_line AS end FROM nodes WHERE file_path = ? AND kind NOT IN ('import', 'export', 'parameter', 'section', 'package', 'namespace') ORDER BY end_line - start_line, start_line DESC").all(file))
    return pieces.get(file)
  }
  const SCRIPT = /\.[cm]?[jt]sx?$/
  const COMMENT = /^\s*(?:\/\/|\/\*|\*(?!\w)|#(?!\s*define\b))/

  /** Who names `nodes`, things of Protobuf files, in the languages whose made code is not in the project: links as the engine has them. */
  const linksTo = nodes => nodes.flatMap(node => {
    if (isFile(node)) {
      return [...bringing(node.filePath)].map(([file, at]) => ({ source: idOfFile(file), target: node.id, kind: 'imports', line: at[0].start }))
    }
    const how = isOne(node) ? written(node) : null
    if (!how) return []
    const links = []
    for (const [file, imports] of reaching(node.filePath)) {
      const lines = linesOf(file)
      const of = way => (SCRIPT.test(file) && way.inScript) || way.word
      if (!lines || (how.beside && !lines.some(line => of(how.beside).test(line)))) continue
      const own = node.kind === 'method' ? /(?:->|\.)\s*$/ : null
      lines.forEach((text, index) => {
        const found = of(how).exec(text)
        if (!found) return
        const line = index + 1
        const isImport = imports.some(at => line >= at.start && line <= at.end)
        if (!isImport && COMMENT.test(text)) return
        const source = isImport ? idOfFile(file) : piecesOf(file).find(piece => piece.start <= line && line <= piece.end)?.id
        const isCall = own ? own.test(text.slice(0, found.index)) : /^\s*\(/.test(text.slice(found.index + found[0].length))
        if (source) links.push({ source, target: node.id, kind: isImport ? 'imports' : isCall ? (own ? 'calls' : 'instantiates') : 'references', line })
      })
    }
    return links
  })

  /** The types that a routine of Go takes and gives, without their packages: another file may call a package otherwise. */
  const typesOf = node => [...(node.signature ?? '').matchAll(/(?:\w+\.)*\b([A-Z]\w*)/g)].map(found => found[1]).join(' ')
  const methodsOf = node => new Map([...graph.getNodesByIds(graph.getOutgoingEdgesFrom([node.id], ['contains']).map(link => link.target)).values()].filter(one => one.kind === 'method' && !one.name.startsWith('mustEmbed')).map(one => [one.name, one]))
  let everyGo = null
  const isMadeOfAny = file => (everyGo ??= new Set([...files().all].flatMap(goOf))).has(file)
  /**
   * Whether `link` to the Go made of a service of `nodes` says only that a type has methods of the same names. The
   * engine asks for no more, and many types have a `Get`. One that offers the service takes and gives its messages too.
   */
  const isAlike = (link, nodes) => {
    if ((link.kind !== 'implements' && link.kind !== 'overrides') || !nodes.some(isOne)) return false
    const [source, target] = [graph.getNode(link.source), graph.getNode(link.target)]
    if (source?.language !== 'go' || target?.language !== 'go') return false
    if (isMadeOfAny(source.filePath)) return true
    if (link.kind === 'overrides') return typesOf(source) !== typesOf(target)
    const has = methodsOf(source)
    return [...methodsOf(target)].some(([name, method]) => !has.has(name) || typesOf(has.get(name)) !== typesOf(method))
  }

  return {
    /** Whether `node` is one of these, or a Protobuf file. */
    isOne: node => isOne(node) || isFile(node),
    madeOf,
    linksTo,
    /** Whether `file` is Go that was made of the file of one of `nodes`: what it holds is no code of anybody's. */
    isMade: (file, nodes) => nodes.some(node => node.language === 'protobuf' && goOf(node.filePath).includes(file)),
    isMadeOfAny,
    isAlike,
    get cut() { return cut },
  }
}

module.exports = { messages }

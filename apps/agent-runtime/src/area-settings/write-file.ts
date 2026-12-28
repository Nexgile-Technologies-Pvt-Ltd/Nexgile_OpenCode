/** Puts settings into the text of a settings file, for the way from the Console back to the file (BAS-2, #1981). What people wrote around them, with their comments, stays. */
import type { Json } from '@nexgile/agent-runtime/contracts'
import { type Document, isAlias, isCollection, isMap, isNode, isScalar, type Node, Pair, parseDocument, visit, YAMLMap } from 'yaml'

export interface SettingForFile {
  areaId: string
  /** `content` or `models.main`. */
  name: string
  /** As the settings file writes it. */
  value: Json
}

/** Where a setting of an area stands in the file. */
export function placeInFile({ areaId, name }: Pick<SettingForFile, 'areaId' | 'name'>): string[] {
  const [id, key] = name.split('.') as [string, string?]
  if (id === 'models' || id === 'modelConnections') return ['models', id === 'models' ? 'areas' : 'areaConnections', areaId, key!]
  return ['areas', areaId, id, ...(key === undefined ? [] : [key])]
}

/** `text` has been read before: it is a file of settings without a mistake. */
export function putIntoFile(text: string, settings: readonly SettingForFile[]): string {
  if (settings.length === 0) return text
  const doc = parseDocument(text)
  // two areas can share what stands behind an anchor: a change of one would be a change of both
  writeAliasesOut(doc)
  for (const setting of settings) put(doc, placeInFile(setting), setting.value)
  // a long text stays on its line: a file of settings is compared line by line
  return doc.toString({ lineWidth: 0 })
}

function writeAliasesOut(doc: Document): void {
  // an anchor can have an alias in it, so once is not enough
  for (let found = true; found; ) {
    found = false
    visit(doc, {
      Alias(_key, alias) {
        found = true
        const copy = alias.resolve(doc)!.clone() as Node
        visit(copy, (_inner, node) => {
          if (isNode(node) && !isAlias(node)) delete (node as { anchor?: string }).anchor
        })
        return copy
      },
    })
  }
  visit(doc, (_key, node) => {
    if (isNode(node) && !isAlias(node)) delete (node as { anchor?: string }).anchor
  })
}

/** What stands under this name. A name that looks like a number, such as `2024`, is a number for the parser. */
const pairOf = (map: YAMLMap, name: string): Pair | undefined => map.items.find(({ key }) => String(isScalar(key) ? key.value : key) === name)

function put(doc: Document, path: string[], value: Json): void {
  let map = doc.contents as YAMLMap
  const set = (name: string, node: Node): void => {
    const pair = pairOf(map, name)
    if (pair) pair.value = node
    else map.add(new Pair(doc.createNode(name), node))
  }
  for (const name of path.slice(0, -1)) {
    let inner = pairOf(map, name)?.value
    // "models:" with nothing behind it
    if (!isMap(inner)) set(name, (inner = new YAMLMap(doc.schema)) as YAMLMap)
    map = inner as YAMLMap
  }
  const name = path.at(-1)!
  const node = doc.createNode(value)
  const before = pairOf(map, name)?.value
  if (isNode(before)) {
    // a comment beside or above what was there tells why somebody chose it, which the next reader wants to know
    node.comment = before.comment ?? null
    node.commentBefore = before.commentBefore ?? null
    if (isCollection(before) && isCollection(node)) node.flow = before.flow ?? false
  }
  set(name, node)
}

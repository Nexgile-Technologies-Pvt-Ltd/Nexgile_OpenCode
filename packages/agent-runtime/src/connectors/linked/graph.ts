/**
 * Files in the libraries of SharePoint, over Microsoft Graph (read on 31 December 2026):
 * - A library by the address of a folder: `GET /sites/{host}:/{path}`, then `GET /sites/{id}/drives`, each with its `webUrl`.
 *   https://learn.microsoft.com/en-us/graph/api/site-getbypath, https://learn.microsoft.com/en-us/graph/api/drive-list
 * - A file by its path: `GET /drives/{id}/root:/{path}`. `cTag` is the tag of its content, and stays when only its name or a column changes.
 *   https://learn.microsoft.com/en-us/graph/api/resources/driveitem
 * - A part of it: `Range` goes to `@microsoft.graph.downloadUrl`, and never to `/content`. The address needs no sign-in and holds for minutes. When a part
 *   cannot be made, the answer is 200 with everything. https://learn.microsoft.com/en-us/graph/api/driveitem-get-content
 */
import type { JsonObject } from '../../contracts/index.ts'
import type { LinkedFile } from '../../contracts/linked-files.ts'
import { isBelow } from '../http/file.ts'
import { type Adapter, type Asks, bytesIn, changed, isAddress, listIn, namesIn, notAFile, notBelow, notThere, sizeIn, steps, textIn, virusIn, way, wrongPlace } from './way.ts'

const HOST = /^[a-z0-9-]+\.sharepoint\.(?:com|us|cn|de)$/i
const LINK = '@microsoft.graph.downloadUrl'

/** The names of an address, without the signs that a browser writes for a space. */
function namesOf(address: string): string[] {
  const { pathname } = new URL(address)
  try {
    return pathname.split('/').filter((one) => one !== '').map((one) => decodeURIComponent(one))
  } catch {
    throw notBelow()
  }
}

/** The library of a folder, and the names from there to the folder. */
async function libraryOf(asks: Asks, below: string): Promise<{ drive: string; site: string; folder: string[] }> {
  if (!URL.canParse(below) || !HOST.test(new URL(below).hostname)) throw wrongPlace('The place is no address of a folder in SharePoint, such as "https://example.sharepoint.com/sites/plans/Shared Documents/Halls".')
  const names = namesOf(below)
  const isNamed = ['sites', 'teams', 'personal'].includes(names[0]?.toLowerCase() ?? '') && names.length > 1
  const { hostname: host, origin } = new URL(below)
  const named = isNamed ? names.slice(0, 2) : []
  const id = textIn((await asks.json(isNamed ? steps(way`/sites/${host}:`, named) : way`/sites/${host}`, { $select: 'id,webUrl' }))?.id)
  if (id === null) throw wrongPlace('The connection does not see the site of this place.')
  const drives = listIn((await asks.json(way`/sites/${id}/drives`, { $select: 'id,name,webUrl' }))?.value)
  const holding = drives.flatMap(({ id, webUrl }) => (textIn(id) !== null && textIn(webUrl) !== null && (isBelow(webUrl as string, below) || sameAddress(webUrl as string, below)) ? [{ drive: id as string, at: namesOf(webUrl as string).length }] : []))
  const [best] = holding.toSorted((a, b) => b.at - a.at)
  if (!best) throw wrongPlace('There is no library at the address of this place that the connection sees.')
  const site = [origin, ...named.map(encodeURIComponent)].join('/')
  asks.mayRead?.({ drive: best.drive, site })
  return { drive: best.drive, site, folder: names.slice(best.at) }
}
const sameAddress = (a: string, b: string): boolean => new URL(a).origin === new URL(b).origin && namesOf(a).join('/') === namesOf(b).join('/')

const itemAt = (asks: Asks, drive: string, names: readonly string[]): Promise<JsonObject | null> => asks.json(steps(way`/drives/${drive}/root:`, names))
const versionOf = ({ cTag, eTag }: JsonObject): string | null => textIn(cTag) ?? textIn(eTag)

/** The file as it is there now, and an address for its bytes. */
async function now(asks: Asks, { key, version }: Pick<LinkedFile, 'key' | 'version'>): Promise<string> {
  const names = JSON.parse(key.path!) as string[]
  asks.mayRead?.({ drive: key.drive!, site: key.site! })
  const item = await itemAt(asks, key.drive!, names)
  if (item === null) throw notThere(names.at(-1)!)
  if (item.malware) throw virusIn(names.at(-1)!)
  if (versionOf(item) !== version) throw changed()
  const link = textIn(item[LINK])
  if (link === null) throw changed()
  return link
}

/** An address holds for minutes, and each part would ask for one of its own. */
const HOLDS_MS = 45_000
const MOST_KEPT = 200

export function graphAdapter(time: () => Date): Adapter {
  const links = new Map<string, { link: string; until: number }>()
  const keyOf = ({ key, version }: Pick<LinkedFile, 'key' | 'version'>): string => JSON.stringify([key.drive, key.path, version])
  const kept = (file: LinkedFile, link: string): string => {
    if (links.size >= MOST_KEPT) links.delete(links.keys().next().value!)
    links.delete(keyOf(file))
    links.set(keyOf(file), { link, until: time().getTime() + HOLDS_MS })
    return link
  }
  return {
    async find(asks, below, at) {
      const { drive, site, folder } = await libraryOf(asks, below)
      let names: string[]
      if (isAddress(at)) {
        const address = at.trim().replace(/[?#].*$/, '')
        if (!URL.canParse(address) || !isBelow(below, address)) throw notBelow()
        names = namesOf(address).slice(namesOf(below).length)
        if (names.length === 0) throw notAFile(address, 'the folder of this place itself')
      } else names = namesIn(at)
      const path = names.join('/')
      const all = [...folder, ...names]
      const item = await itemAt(asks, drive, all)
      if (item === null) throw notThere(path)
      if (item.folder) throw notAFile(path, 'a folder')
      if (item.remoteItem) throw notAFile(path, 'a shortcut to something in another library')
      if (item.package || !item.file) throw notAFile(path, 'a notebook')
      if (item.malware) throw virusIn(path)
      const [size, version] = [sizeIn(item.size), versionOf(item)]
      if (size === null || version === null) throw notThere(path)
      const link = textIn(item[LINK])
      const file = { key: { drive, site, path: JSON.stringify(all) }, version, size }
      if (link !== null) kept(file, link)
      return { ...file, name: textIn(item.name) ?? names.at(-1)!, path }
    },
    async look(asks, file) {
      kept(file, await now(asks, file))
    },
    async read(asks, file, from, to) {
      const known = links.get(keyOf(file))
      const isKnown = known !== undefined && known.until > time().getTime()
      const came = await asks.part({ address: isKnown ? known.link : kept(file, await now(asks, file)) }, from, to)
      if (came.kind !== 'other' || !isKnown) return bytesIn(came, file, from, to)
      // the address has ended before its time
      links.delete(keyOf(file))
      return bytesIn(await asks.part({ address: kept(file, await now(asks, file)) }, from, to), file, from, to)
    },
  }
}

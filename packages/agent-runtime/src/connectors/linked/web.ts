/**
 * Files behind a connection of the kind `http`: a store such as Amazon S3, and every server that knows ranges (read on 31 December 2026).
 * - `HEAD` says how large a file is and which version it has: `ETag`, or else `Last-Modified`.
 *   https://docs.aws.amazon.com/AmazonS3/latest/API/API_HeadObject.html
 * - `GET` with `Range` gives a part, and with `If-Match` only of this version: else 412. S3 takes one range in a request.
 *   https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html
 * - A weak tag (`W/`) fits no `If-Match`: https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.1. There the tag of each part is compared.
 */
import { type LinkedFile, type LinkedFound, LinkedRefused } from '../../contracts/linked-files.ts'
import { isBelow, nameIn } from '../http/file.ts'
import type { OpenSystem } from '../http/way.ts'
import type { HttpSettings } from '../http/settings.ts'
import { bytesIn, changed, isAddress, namesIn, notAFile, notBelow, notThere, partIn, rangeOf, sizeIn, wrongPlace } from './way.ts'

type System = Pick<OpenSystem<HttpSettings>, 'ask' | 'settings'>
const HEADERS = { accept: '*/*', 'accept-encoding': 'identity', 'user-agent': 'Nexgile-Agents' }

const versionOf = (headers: Headers): string | null => headers.get('etag') ?? headers.get('last-modified')
const isStrong = (version: string): boolean => version.startsWith('"')

/** A folder at the server of the connection: its address, or the way to it from there. It ends with "/". */
function folderOf({ url }: HttpSettings, below: string): string {
  const base = url.replace(/\/*$/, '/')
  const said = below.trim()
  if (!isAddress(said)) return said === '' ? base : `${base}${namesIn(said).map(encodeURIComponent).join('/')}/`
  const folder = said.replace(/[?#].*$/, '').replace(/\/*$/, '/')
  if (!URL.canParse(folder) || (folder !== base && !isBelow(base, folder))) throw wrongPlace('The address of this place does not lie below the one of its connection.')
  return folder
}

/** What the server says about the file at this address. Null: nothing is there. */
const lookAt = ({ ask }: System, url: string): Promise<{ size: number | null; version: string | null; name: string | null } | null> =>
  ask({ method: 'HEAD', url, headers: new Headers(HEADERS), body: null }, async ({ status, headers }) =>
    status === 404 ? null : { size: headers.has('content-encoding') ? null : sizeIn(headers.get('content-length')), version: versionOf(headers), name: nameIn(headers.get('content-disposition')) }, { takesStatus: [404] })

export async function findOnWeb(system: System, below: string, at: string): Promise<LinkedFound> {
  const folder = folderOf(system.settings, below)
  let url: string
  if (isAddress(at)) {
    // what stands behind "?" may be a right that somebody else has, and it is not kept
    url = at.trim().replace(/[?#].*$/, '')
    if (!isBelow(folder, url)) throw notBelow()
    url = new URL(url).href
  } else url = `${folder}${namesIn(at).map(encodeURIComponent).join('/')}`
  const path = decodeURIComponent(url.slice(folder.length))
  if (path === '' || path.endsWith('/')) throw notAFile(path, 'a folder')
  const found = await lookAt(system, url)
  if (found === null) throw notThere(path)
  if (found.size === null) throw new LinkedRefused('only_whole', 'The server does not say how large this file is, so nobody can ask for a part of it. Hand in the file itself.')
  if (found.version === null) throw new LinkedRefused('no_version', 'The server does not say which version of the file it gives (ETag or Last-Modified), so nobody would notice a change. Hand in the file itself.')
  return { key: { url }, version: found.version, size: found.size, path, name: found.name ?? path.split('/').at(-1)! }
}

/** The address was saved with the file. The connection may lead somewhere else by now. */
function addressOf({ url }: HttpSettings, { key }: LinkedFile): string {
  if (!isBelow(url.replace(/\/*$/, '/'), key.url!)) throw notBelow()
  return key.url!
}

export async function lookOnWeb(system: System, file: LinkedFile): Promise<void> {
  const found = await lookAt(system, addressOf(system.settings, file))
  if (found === null) throw notThere('that was handed in')
  if (found.version !== file.version) throw changed()
}

export async function readOnWeb({ ask, settings }: System, file: LinkedFile, from: number, to: number): Promise<Uint8Array> {
  const headers = new Headers({ ...HEADERS, range: rangeOf(from, to), ...(isStrong(file.version) && { 'if-match': file.version }) })
  const came = await ask({ method: 'GET', url: addressOf(settings, file), headers, body: null }, async (response) => {
    const now = versionOf(response.headers)
    if (response.ok && now !== null && now !== file.version) {
      await response.body?.cancel()
      return { kind: 'other' as const }
    }
    return partIn(response, from, to)
  }, { takesStatus: [404, 412, 416] })
  return bytesIn(came, file, from, to)
}

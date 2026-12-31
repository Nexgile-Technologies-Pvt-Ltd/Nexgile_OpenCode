/**
 * The hosts on which the files of the made-up OneDrive and SharePoint lie (BAS-3, #1982): the addresses for a download and for an
 * upload in parts that Microsoft Graph and Teams hand out.
 *
 * Such an address opens the file by itself (`url`): "Don't include the Authorization header when issuing the PUT call". The ones of
 * a bot in Teams want a token of the app for the host of the file (`bot`), got with a certificate:
 * https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/bots-filesv4
 */
import { randomBytes, randomUUID } from 'node:crypto'
import type { Answer, AppCall, Around } from '../core.ts'
import type { Token } from '../oauth.ts'
import { FILE_HOSTS, MAIL_HOST, tokenOf } from './entra.ts'

export interface HostedFile { name: string; type: string; bytes: Uint8Array }
export type Opens = 'url' | 'bot'

const PART = 327_680
const LARGEST_PART = 60 * 1024 * 1024

interface Download { file: () => HostedFile | null; until: number; opens: Opens }
interface Upload {
  until: number
  opens: Opens
  total: number | null
  parts: Uint8Array[]
  got: number
  /** What was sent in parts whose size is no multiple of 320 KiB. */
  uneven: boolean
  done(bytes: Uint8Array): Answer
  commit: boolean
  /** A file of a mail: parts of any size up to 4 MB, and other answers. */
  outlook: boolean
}
const LARGEST_OUTLOOK_PART = 4 * 1024 * 1024

const error = (status: number, code: string, message: string): Answer => ({ status, body: { error: { code, message } } })

export class FileHost {
  private downloads = new Map<string, Download>()
  private uploads = new Map<string, Upload>()
  /** Where somebody hears how far a copy is: https://learn.microsoft.com/en-us/graph/long-running-actions */
  private monitors = new Map<string, () => Answer>()

  constructor(private readonly around: Around, private readonly look: (token: string | null) => Token | string) {}

  private place = (site: string) => `${this.around.at(site.startsWith('/personal/') ? FILE_HOSTS[0] : FILE_HOSTS[1])}${site}`

  /** `site`: `/personal/mia_acme_test` or `/sites/finance`. The file is read when somebody opens the address. */
  download(site: string, file: () => HostedFile | null, opens: Opens = 'url', minutes = 60): string {
    const id = randomBytes(18).toString('base64url')
    this.downloads.set(id, { file, opens, until: this.around.now().getTime() + minutes * 60_000 })
    return `${this.place(site)}/_layouts/15/download.aspx?UniqueId=${id}&Translate=false&ApiVersion=2.0${opens === 'url' ? '&tempauth=made-up' : ''}`
  }

  monitor(site: string, look: () => Answer): string {
    const id = randomUUID()
    this.monitors.set(id, look)
    return `${this.place(site)}/_api/v2.0/monitor/${id}`
  }

  /** `commit`: the file is made only when the app says so (`deferCommit`). */
  upload(site: string, done: (bytes: Uint8Array) => Answer, { opens = 'url' as Opens, minutes = 7 * 24 * 60, commit = false } = {}): { uploadUrl: string; expirationDateTime: string } {
    const id = randomBytes(18).toString('base64url')
    const until = this.around.now().getTime() + minutes * 60_000
    this.uploads.set(id, { until, opens, total: null, parts: [], got: 0, uneven: false, done, commit, outlook: false })
    return { uploadUrl: `${this.place(site)}/_api/v2.0/drive/uploadSession?guid=${id}&overwrite=True${opens === 'url' ? '&tempauth=made-up' : ''}`, expirationDateTime: new Date(until).toISOString() }
  }

  /** For a file of a mail: https://learn.microsoft.com/en-us/graph/outlook-large-attachments */
  uploadToMail(path: string, done: (bytes: Uint8Array) => Answer): { uploadUrl: string; expirationDateTime: string; nextExpectedRanges: string[] } {
    const id = randomBytes(18).toString('base64url')
    const until = this.around.now().getTime() + 60 * 60_000
    this.uploads.set(id, { until, opens: 'url', total: null, parts: [], got: 0, uneven: false, done, commit: false, outlook: true })
    return { uploadUrl: `${this.around.at(MAIL_HOST)}/api/v2.0${path}/AttachmentSessions('${id}')?authtoken=made-up`, expirationDateTime: new Date(until).toISOString(), nextExpectedRanges: ['0-'] }
  }

  /** Null, or why the call may not. */
  private refused(call: AppCall, opens: Opens): Answer | null {
    const token = tokenOf(call)
    if (opens === 'url') return token === null ? null : error(401, 'unauthenticated', 'The address carries its own proof: send no Authorization header.')
    const found = this.look(token)
    if (typeof found === 'string') return error(401, 'unauthenticated', `The access token is ${found}.`)
    if (found.grant.audience !== `https://${call.host}` || found.grant.person !== null) return error(401, 'unauthenticated', `The token is not an app-only token for https://${call.host}/.default.`)
    if (found.grant.proof !== 'certificate') return error(401, 'unauthenticated', 'A token that was acquired with a client secret opens no file.')
    return null
  }

  handle(call: AppCall): Answer {
    const url = new URL(`http://x${call.path}`)
    if (url.pathname.endsWith('/_layouts/15/download.aspx')) {
      const found = this.downloads.get(call.query.get('UniqueId') ?? '')
      if (!found || found.until <= this.around.now().getTime()) return error(404, 'itemNotFound', 'The address has ended, or was never given.')
      const no = this.refused(call, found.opens)
      if (no) return no
      if (call.method !== 'GET' && call.method !== 'HEAD') return error(405, 'invalidRequest', 'This address is read.')
      const file = found.file()
      if (!file) return error(404, 'itemNotFound', 'The file is gone.')
      const range = /^bytes=(\d+)-(\d*)$/.exec(call.headers.range ?? '')
      const headers = { 'content-type': file.type, 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`, 'accept-ranges': 'bytes' }
      if (!range) return { status: 200, headers, body: file.bytes }
      const [from, to] = [Number(range[1]), Math.min(range[2] ? Number(range[2]) : Infinity, file.bytes.byteLength - 1)]
      return from > to ? { status: 416, headers: { 'content-range': `bytes */${file.bytes.byteLength}` } } : { status: 206, headers: { ...headers, 'content-range': `bytes ${from}-${to}/${file.bytes.byteLength}` }, body: file.bytes.subarray(from, to + 1) }
    }
    if (url.pathname.endsWith('/_api/v2.0/drive/uploadSession')) return this.part(call, call.query.get('guid') ?? '')
    const look = /\/_api\/v2\.0\/monitor\/([\w-]+)$/.exec(url.pathname)?.[1]
    if (look) return this.refused(call, 'url') ?? this.monitors.get(look)?.() ?? error(404, 'itemNotFound', 'The operation is not known any more.')
    const session = /\/AttachmentSessions\('([^']+)'\)$/.exec(url.pathname)?.[1]
    if (session) return this.part(call, session)
    return error(404, 'itemNotFound', 'There is nothing here.')
  }

  private part(call: AppCall, id: string): Answer {
    const upload = this.uploads.get(id)
    if (!upload || upload.until <= this.around.now().getTime()) return error(404, 'itemNotFound', 'The upload session was not found.')
    const no = this.refused(call, upload.opens)
    if (no) return no
    const status = { expirationDateTime: new Date(upload.until).toISOString(), nextExpectedRanges: upload.total !== null && upload.got >= upload.total ? [] : [`${upload.got}-${upload.total === null ? '' : upload.total - 1}`] }
    const finish = (): Answer => {
      const answer = upload.done(Buffer.concat(upload.parts))
      // "The upload session is preserved until the expiration time" when the last step went wrong
      if (answer.status < 300) this.uploads.delete(id)
      return answer
    }
    if (call.method === 'GET') return { status: 200, body: status }
    if (call.method === 'DELETE') {
      this.uploads.delete(id)
      return { status: 204 }
    }
    if (call.method === 'POST') return upload.commit && upload.total !== null && upload.got === upload.total ? finish() : error(400, 'invalidRequest', 'There is no complete file to make.')
    if (call.method !== 'PUT') return error(405, 'invalidRequest', 'A part comes with PUT.')
    const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(call.headers['content-range'] ?? '')
    if (!range) return error(400, 'invalidRequest', 'The Content-Range header is missing or malformed.')
    const [from, to, total] = [Number(range[1]), Number(range[2]), Number(range[3])]
    if (to < from || to >= total || call.body.byteLength !== to - from + 1) return error(400, 'invalidRequest', 'The Content-Range header does not fit the length of the body.')
    if (upload.outlook && call.body.byteLength > LARGEST_OUTLOOK_PART) return error(413, 'RequestEntityTooLarge', 'A part of a file of a mail has at most 4 MB.')
    if (call.body.byteLength >= LARGEST_PART) return error(413, 'invalidRequest', 'A part has less than 60 MiB.')
    if (upload.total !== null && upload.total !== total) return error(400, 'invalidRequest', 'The total size is another one than in the parts before.')
    if (from !== upload.got) return error(416, 'invalidRange', `The next part starts at ${upload.got}.`)
    upload.total = total
    upload.parts.push(call.body)
    upload.got = to + 1
    if (upload.got < total) {
      if (upload.outlook) return { status: 200, body: { ExpirationDateTime: status.expirationDateTime, nextExpectedRanges: [String(upload.got)] } }
      upload.uneven ||= call.body.byteLength % PART !== 0
      return { status: 202, body: { ...status, nextExpectedRanges: [`${upload.got}-${total - 1}`] } }
    }
    if (upload.uneven) return error(400, 'invalidRequest', 'The size of a part before the last one is a multiple of 320 KiB (327,680 bytes): the file could not be put together.')
    return upload.commit ? { status: 202, body: { ...status, nextExpectedRanges: [] } } : finish()
  }

  reset(): void {
    this.downloads = new Map()
    this.uploads = new Map()
    this.monitors = new Map()
  }
}

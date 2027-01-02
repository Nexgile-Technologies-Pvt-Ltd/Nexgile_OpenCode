/**
 * The lines in which Git and its server speak with each other: four digits with the length, and so many bytes (https://git-scm.com/docs/gitprotocol-common).
 * The box asks a server through the service of the boxes, which reads here what it wants. The Runtime itself only pushes.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { GIT_ID, NO_ID } from './objects.ts'

/** `null` is the line without a word, which ends a part. `1` and `2`: the ones between two parts, and at the end of an answer. */
export type Line = Buffer | null | 1 | 2

export class NoLines extends Error {
  override readonly name = 'NoLines'
}

export const line = (text: string | Uint8Array): Buffer => {
  const bytes = typeof text === 'string' ? Buffer.from(text) : Buffer.from(text)
  return Buffer.concat([Buffer.from((bytes.length + 4).toString(16).padStart(4, '0')), bytes])
}
export const END = Buffer.from('0000')

/** Every line that is whole, and how many bytes they had. */
export function readLines(given: Uint8Array, most = Infinity): { lines: Line[]; read: number } {
  const bytes = Buffer.from(given.buffer, given.byteOffset, given.byteLength)
  const lines: Line[] = []
  let at = 0
  while (at + 4 <= bytes.length && lines.length < most) {
    const head = bytes.toString('latin1', at, at + 4)
    if (!/^[0-9a-f]{4}$/i.test(head)) throw new NoLines('This is not what a Git server says.')
    const size = Number.parseInt(head, 16)
    if (size < 4) {
      if (size === 3) throw new NoLines('This is not what a Git server says.')
      lines.push(size === 0 ? null : (size as 1 | 2))
      at += 4
      continue
    }
    if (at + size > bytes.length) break
    lines.push(bytes.subarray(at + 4, at + size))
    at += size
  }
  return { lines, read: at }
}
const textOf = (one: Line | undefined): string | null => (Buffer.isBuffer(one) ? one.toString('utf8').replace(/\n$/, '') : null)

export interface Advertised {
  /** By the whole name: `refs/heads/main`. */
  refs: Map<string, string>
  can: string[]
  /** Where the server begins. Null: it does not say it, or nothing is there yet. */
  mainBranch: string | null
}

/** What a server has, as it says it before a fetch or a push (https://git-scm.com/docs/gitprotocol-http#_smart_clients). */
export function readAdvertised(body: Uint8Array, service: 'git-upload-pack' | 'git-receive-pack'): Advertised {
  const { lines } = readLines(body)
  if (textOf(lines[0]) !== `# service=${service}`) throw new NoLines('This is no Git server, or not the address of a repository.')
  const refs = new Map<string, string>()
  let can: string[] = []
  for (const [nth, one] of lines.slice(1).filter(Buffer.isBuffer).entries()) {
    const [said = '', capabilities] = one.toString('utf8').replace(/\n$/, '').split('\0')
    if (nth === 0) can = capabilities?.trim().split(' ') ?? []
    const [id = '', name = ''] = [said.slice(0, said.indexOf(' ')), said.slice(said.indexOf(' ') + 1)]
    if (id.length === 64) throw new NoLines('This repository names its commits by SHA-256. Only those with SHA-1 can be used yet.')
    if (GIT_ID.test(id) && id !== NO_ID && name.startsWith('refs/')) refs.set(name, id)
    else if (GIT_ID.test(id) && name === 'HEAD') refs.set('HEAD', id)
  }
  const said = can.find((one) => one.startsWith('symref=HEAD:'))?.slice('symref=HEAD:'.length)
  return { refs, can, mainBranch: said?.startsWith('refs/heads/') ? said.slice('refs/heads/'.length) : null }
}

/** One change of one branch, and the objects for it. */
export const pushBody = ({ from, to, ref, can }: { from: string; to: string; ref: string; can: readonly string[] }, pack: Uint8Array): Uint8Array =>
  Buffer.concat([line(`${from} ${to} ${ref}\0${['report-status', ...(can.includes('side-band-64k') ? ['side-band-64k'] : [])].join(' ')}`), END, pack])

export type Pushed = { kind: 'done' } | { kind: 'refused'; why: string }
/** What the server says of a push. Null: it breaks off before it has said what became of it. */
export function readPushed(body: Uint8Array, ref: string): Pushed | null {
  let { lines } = readLines(body)
  const said: string[] = []
  const isBanded = lines.some((one) => Buffer.isBuffer(one) && one[0]! <= 3)
  if (isBanded) {
    const report: Buffer[] = []
    for (const one of lines) {
      if (!Buffer.isBuffer(one)) continue
      if (one[0] === 1) report.push(one.subarray(1))
      else said.push(one.subarray(1).toString('utf8'))
    }
    ;({ lines } = readLines(Buffer.concat(report)))
  }
  const words = startOf(said.join('').replace(/\u001b\[[0-9;]*m/g, '').split('\n').map((one) => one.trim()).filter((one) => one !== '').join(' '), 1_000)
  const texts = lines.map(textOf)
  const unpacked = texts.find((one) => one?.startsWith('unpack '))
  if (unpacked && unpacked !== 'unpack ok') return { kind: 'refused', why: [unpacked.slice('unpack '.length), words].filter(Boolean).join('. ') }
  if (texts.includes(`ok ${ref}`)) return { kind: 'done' }
  const no = texts.find((one) => one?.startsWith(`ng ${ref} `))
  if (no) return { kind: 'refused', why: [no.slice(`ng ${ref} `.length), words].filter(Boolean).join('. ') }
  return isBanded && words !== '' && !unpacked ? { kind: 'refused', why: words } : null
}

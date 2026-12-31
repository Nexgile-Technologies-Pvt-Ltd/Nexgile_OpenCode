/**
 * Where GitHub keeps what it does not give itself: the files of a release, the log of a job, what a run has left. Whoever asks for one hears a link that
 * holds the right to it for a minute, and nobody signs in there (https://docs.github.com/en/rest/actions/workflow-jobs#download-job-logs-for-a-workflow-run).
 */
import { MOST_OF_A_FILE } from '../files.ts'
import type { AskedAnswer, FileThere } from '../index.ts'
import { type Asks, MOST_BYTES } from './common.ts'

const HOSTS = [['files', /^https:\/\/[^/?#]+\.githubusercontent\.com\//i], ['logs', /^https:\/\/[^/?#]+\.blob\.core\.windows\.net\//i]] as const
/** The name of the address in the description. A link to somewhere else is refused there, with its reason. */
const storeOf = (link: string): string => HOSTS.find(([, host]) => host.test(link))?.[0] ?? 'files'

/** What lies behind an answer that only says where it is, for a function that gives it on as it came. */
export async function fromStore({ ask }: Asks, { headerOf }: Pick<AskedAnswer, 'headerOf'>, about: { name: string; type: string | null }): Promise<FileThere> {
  const link = headerOf('location')
  if (link === null) throw new TypeError('no address of the file')
  return (await ask({ at: storeOf(link), method: 'GET', path: '/' }, {}, { link, asFile: MOST_OF_A_FILE, goesOn: () => about })).file!
}

/** So much of a text is read from its end. */
const END_BYTES = 65_536
/** "bytes 0-65535/209715200" */
const sizeIn = ({ headerOf, status }: Pick<AskedAnswer, 'headerOf' | 'status'>): number | null => {
  const [, whole] = status === 206 ? (/\/(\d+)$/.exec(headerOf('content-range') ?? '') ?? []) : []
  return whole === undefined ? null : Number(whole)
}
/**
 * The last part of a text that can be hundreds of megabytes long, with two small questions. This store does not know "the last 64 KB", so the first one
 * says how long it is.
 */
export async function endInStore({ ask }: Asks, { headerOf }: Pick<AskedAnswer, 'headerOf'>): Promise<{ text: string; bytes: number; isWhole: boolean }> {
  const link = headerOf('location')
  if (link === null) throw new TypeError('no address of the log')
  const part = (from: number, to: number) => ask({ at: storeOf(link), method: 'GET', path: '/', headers: { Range: `bytes=${from}-${to}` } }, {}, { link, asFile: MOST_BYTES, takes: [416] })
  const first = await part(0, END_BYTES - 1)
  // "416 Range Not Satisfiable": there is nothing in it
  if (first.status === 416) return { text: '', bytes: 0, isWhole: true }
  // a store that takes no notice of the range gives all of it
  const size = sizeIn(first) ?? first.file!.bytes.length
  const isWhole = first.file!.bytes.length >= size
  const bytes = size <= END_BYTES ? first.file!.bytes : isWhole ? first.file!.bytes.subarray(-END_BYTES) : (await part(size - END_BYTES, size - 1)).file!.bytes
  const text = new TextDecoder().decode(bytes)
  // the first line of a part has lost its beginning
  return { text: size <= END_BYTES ? text : text.slice(text.indexOf('\n') + 1), bytes: size, isWhole: size <= END_BYTES }
}

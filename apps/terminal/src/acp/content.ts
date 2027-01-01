/** What a person sends from an editor (words, files, a part of a file, pictures), as a message of a chat. */
import type { FileAttachment } from '@nexgile/shared/utils/files'
import { isAbsolute, relative } from 'node:path'
import { clean } from '../screen/text'
import { withMentions } from '../talk/files'
import { RPC_ERROR, RpcError } from './json-rpc'
import { fenced } from './markdown'

export interface Written {
  text: string
  files: FileAttachment[]
}

/** A longer text goes along as a file, of which the agent reads the parts that it needs */
const IN_THE_MESSAGE = 60_000
const PICTURES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }

const wrong = (message: string): RpcError => new RpcError(RPC_ERROR.invalidParams, message)
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null)

/** `file:///work/a%20b.ts#L3-9`: the path, and which lines are meant. Null for what is no file. */
export function fileOf(uri: string): { path: string; lines: string | null } | null {
  if (!/^file:/i.test(uri)) return isAbsolute(uri) || /^[A-Za-z]:[\\/]/.test(uri) ? { path: uri, lines: null } : null
  let url: URL
  try { url = new URL(uri) } catch { return null }
  const path = decodeURIComponent(url.pathname)
  const found = /^#L(\d+)(?:C\d+)?(?:[-:]L?(\d+))?/.exec(url.hash)
  return {
    // file:///C:/work, file://server/share
    path: /^\/[A-Za-z]:/.test(path) ? path.slice(1).replaceAll('/', '\\') : url.host && url.host !== 'localhost' ? `\\\\${url.host}${path.replaceAll('/', '\\')}` : path,
    lines: found ? (found[2] && found[2] !== found[1] ? `lines ${found[1]} to ${found[2]}` : `line ${found[1]}`) : null,
  }
}

/** As a person names a file of this folder. */
export function named(path: string, folder: string): string {
  const inside = relative(folder, path)
  return inside && !inside.startsWith('..') && !isAbsolute(inside) ? inside : path
}

function mention(uri: string, name: string, folder: string): string {
  const file = fileOf(uri)
  if (!file) return /^https?:/i.test(uri) ? `[${clean(name || uri)}](${uri})` : clean(name || uri)
  const path = named(file.path, folder)
  const sent = withMentions(`@"${path}"`, folder)
  // A file that is not there keeps its name, for the agent to look for
  return `${sent.startsWith('@') ? path : sent}${file.lines ? ` (${file.lines})` : ''}`
}

/** Everything that the message holds, in its order. */
export function readPrompt(blocks: unknown, folder: string): Written {
  if (!Array.isArray(blocks)) throw wrong('A prompt is a list of blocks.')
  const files: FileAttachment[] = []
  let words = ''
  const add = (part: string) => { words += words && part && !/\s$/.test(words) && !/^\s/.test(part) ? ` ${part}` : part }
  const addPicture = (data: string, mimeType: string) => {
    const ending = PICTURES[mimeType.toLowerCase()]
    if (!ending) throw wrong(`The agent does not read pictures of the kind ${mimeType}. It reads PNG, JPEG, GIF and WebP.`)
    const name = `picture-${files.length + 1}.${ending}`
    files.push({ type: 'image', path: name, name, mimeType: mimeType.toLowerCase(), base64: data, size: Math.floor(data.length * 3 / 4) })
  }
  for (const block of blocks as Array<Record<string, unknown> | null>) {
    switch (block?.type) {
      case 'text': add(withMentions(text(block.text) ?? '', folder)); break
      case 'resource_link': add(mention(text(block.uri) ?? '', text(block.title) ?? text(block.name) ?? '', folder)); break
      case 'image': addPicture(text(block.data) ?? '', text(block.mimeType) ?? ''); break
      case 'resource': {
        const resource = (block.resource ?? {}) as Record<string, unknown>
        const uri = text(resource.uri) ?? ''
        const file = fileOf(uri)
        const name = file ? `${named(file.path, folder)}${file.lines ? ` (${file.lines})` : ''}` : uri
        const body = text(resource.text)
        if (body === null) {
          const mimeType = text(resource.mimeType) ?? ''
          if (!PICTURES[mimeType]) throw wrong(`The agent cannot read ${name} here. Name the file instead: it reads it itself.`)
          addPicture(text(resource.blob) ?? '', mimeType)
        } else if (body.length <= IN_THE_MESSAGE) add(`\n\n${clean(name)}, as the editor sent it:\n\n${fenced(body)}\n\n`)
        else {
          const own = `${files.length + 1}-${clean(name).split(/[\\/]/).at(-1)!.replace(/[^\w.-]+/g, '-').slice(0, 80) || 'text'}.txt`
          files.push({ type: 'text', path: own, name: own, mimeType: 'text/plain', text: body, size: Buffer.byteLength(body) })
          add(`${clean(name)} (in the file ${own} that comes with this message)`)
        }
        break
      }
      case 'audio': throw wrong('The agent does not listen to recordings.')
      default: throw wrong(`The agent does not know blocks of the kind "${String(block?.type)}".`)
    }
  }
  if (!words.trim() && !files.length) throw wrong('The prompt is empty.')
  return { text: words.trim() || 'Look at this.', files }
}

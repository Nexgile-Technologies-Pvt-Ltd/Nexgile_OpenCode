/** `@` for files: written as a person writes a path, sent as the app sends it (`[file:src/cart.ts]`). */
import { statSync } from 'node:fs'
import { resolve } from 'node:path'

const WRITTEN = /(^|[\s(])@(?:"([^"\n]+)"|([^\s"]+))/g
const SENT = /(?<!#\[)\[(?:file|folder):([^\]\n]+)\]/g

function kindOf(path: string, folder: string): 'file' | 'folder' | null {
  try {
    const stat = statSync(resolve(folder, path))
    return stat.isDirectory() ? 'folder' : stat.isFile() ? 'file' : null
  } catch {
    return null
  }
}

/** Every `@path` of something that is there becomes a mention; any other `@word` (a person, a decorator) stays as it was written. */
export function withMentions(text: string, folder: string): string {
  return text.replace(WRITTEN, (whole, before: string, quoted: string | undefined, plain: string | undefined) => {
    for (const [path, rest] of quoted === undefined ? [[plain!, ''], [plain!.replace(/[.,;:!?)]+$/, ''), /[.,;:!?)]+$/.exec(plain!)?.[0] ?? '']] as const : [[quoted, '']] as const) {
      const kind = path && !path.includes(']') ? kindOf(path, folder) : null
      if (kind) return `${before}[${kind}:${path.replace(/[\\/]$/, '')}]${rest}`
    }
    return whole
  })
}

/** How a mention is read in the terminal. */
export function asWritten(text: string): string {
  return text.replace(SENT, (_whole, path: string) => (/\s/.test(path) ? `@"${path}"` : `@${path}`))
}

/** What is looked for when the cursor stands in `… @src/ca`: the part after the sign, and where the sign stands. */
export function fileLookedFor(before: string): { looked: string; from: number } | null {
  const found = /(?:^|[\s(])@(?:"([^"\n]*)|([^\s"]*))$/.exec(before)
  if (!found) return null
  return { looked: found[1] ?? found[2] ?? '', from: before.lastIndexOf('@') }
}

export const writtenPath = (path: string): string => (/\s/.test(path) ? `@"${path}" ` : `@${path} `)

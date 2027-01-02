/**
 * The code blocks of an Ask the agent answer, compared with the files they stand beside (`@nexgile/shared/specs/quoted-code`)
 * while the runner still has the checkouts as the answer read them. Reads only files inside the checkouts folder, none that
 * a link leads out of, and answers with lines of the answer itself, never with text of a file.
 */
import { realpath, stat } from '@nexgile/shared/utils/guarded-fs-promises'
import { join, sep } from 'path'
import { decodeSource } from '@nexgile/shared/codebase-index/charset'
import { compareQuoted, quotedCode, type QuotedCodeDifference } from '@nexgile/shared/specs/quoted-code'
import { readProjectFile } from '@nexgile/shared/agent/project-files'

/** A larger file is not compared. */
const FILE_BYTES_MAX = 4 * 1024 * 1024

/** Where the code of a release is, beside the repositories (`apps/cloud-runner/src/github/releases.ts`). */
const RELEASES_FOLDER = '.releases'

async function fileText(root: string, repository: string, path: string): Promise<string | null> {
  try {
    const inside = await realpath(join(root, ...(repository.includes('@') ? [RELEASES_FOLDER] : []), repository))
    const file = await realpath(join(inside, path))
    if (!inside.startsWith(root + sep) || !file.startsWith(inside + sep)) return null
    const info = await stat(file)
    if (!info.isFile() || info.size > FILE_BYTES_MAX) return null
    return decodeSource(await readProjectFile(file))?.text ?? null
  } catch {
    return null
  }
}

/** The blocks that are a quote of their file with lines that the file does not have. */
export async function quotedCodeDifferences(answer: string, workingDirectory: string): Promise<QuotedCodeDifference[]> {
  const root = await realpath(workingDirectory).catch(() => null)
  if (root === null) return []
  const files = new Map<string, Promise<string | null>>()
  const found = new Map<string, QuotedCodeDifference>()
  for (const block of quotedCode(answer)) {
    let best: QuotedCodeDifference | null = null
    for (const source of block.sources) {
      const key = `${source.repository}/${source.path}`
      if (!files.has(key)) files.set(key, fileText(root, source.repository, source.path))
      const text = await files.get(key)!
      const compared = text === null ? null : compareQuoted(block.lines, text)
      if (compared && (!best || compared.missing < best.missing)) best = { marker: source.marker, ...compared }
    }
    if (!best || best.missing === 0) continue
    // two blocks beside one link are told of together
    const before = found.get(best.marker)
    found.set(best.marker, before ? { marker: best.marker, lines: before.lines + best.lines, missing: before.missing + best.missing, examples: [...before.examples, ...best.examples].slice(0, 5) } : best)
  }
  return [...found.values()]
}

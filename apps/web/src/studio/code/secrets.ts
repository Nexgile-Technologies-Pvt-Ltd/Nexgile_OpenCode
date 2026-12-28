/** Keys and passwords that the person is about to save (STU-6). A version keeps them for good, so they are asked before. */
import type { Finding } from '@nexgile/agent-spec/check'
import { isNoText, placesOf } from '@nexgile/agent-spec/files'
import { lineOfSecret, secretPlaces } from '@nexgile/agent-spec/secrets'
import { textOf, type CodeSnapshot } from './code-store'

export interface SecretLine {
  file: string
  line: number
}

/**
 * The lines with a key or a password that the version before does not have. `findings` is what the check found in these files. Without it,
 * when the check does not run, only what looks like a key by itself is found, and not a password by the name of its field.
 */
export function secretsToSave({ base, changes, files }: Pick<CodeSnapshot, 'base' | 'changes' | 'files'>, findings: readonly Finding[] | null): SecretLine[] {
  return [...changes.keys()].sort().flatMap((file) => {
    const text = textOf(files, file)
    if (text === undefined) return []
    if (isNoText(text)) {
      const isNew = lineOfSecret(textOf(base.files, file) ?? '') === null && (findings ? findings.some((one) => one.code === 'SECRET_IN_PACKAGE' && one.file === file) : lineOfSecret(text) !== null)
      return isNew ? [{ file, line: 1 }] : []
    }
    const at = placesOf(text)
    const lines = findings
      ? findings.flatMap((finding) => (finding.code === 'SECRET_IN_PACKAGE' && finding.file === file ? [finding.line ?? 1] : []))
      : secretPlaces(text).map(([start]) => at(start).line)
    if (lines.length === 0) return []
    const before = new Set((textOf(base.files, file) ?? '').split('\n').map((line) => line.trim()))
    const now = text.split('\n')
    return [...new Set(lines)].filter((line) => !before.has((now[line - 1] ?? '').trim())).sort((a, b) => a - b).map((line) => ({ file, line }))
  })
}

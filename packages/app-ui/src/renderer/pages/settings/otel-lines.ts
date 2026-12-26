/** The lines of the OpenTelemetry form: headers as "Name: value" and resource attributes as "key=value". */
import { isValidHeaderName, unsendableHeaderCharacter } from '@config/provider-options'

/** The name and the value of a line, or null for one that has no name before the separator. */
function parseLine(line: string, separator: ':' | '='): [string, string] | null {
  const at = line.indexOf(separator)
  const key = at < 0 ? '' : line.slice(0, at).trim()
  return key ? [key, line.slice(at + 1).trim()] : null
}

/** "Key: value" lines (headers) or "key=value" lines (attributes) into a record. */
export function parseLines(text: string, separator: ':' | '='): Record<string, string> {
  return Object.fromEntries(text.split('\n').flatMap((line) => { const read = parseLine(line, separator); return read ? [read] : [] }))
}

/** The number of the first line that `parseLines` would leave out although something is written there; null when it reads all. */
export function unreadableLine(text: string, separator: ':' | '='): number | null {
  const at = text.split('\n').findIndex((line) => line.trim() !== '' && !parseLine(line, separator))
  return at < 0 ? null : at + 1
}

/**
 * The first header that no request can carry: its line, and the place of the character in its value (0 when its name is
 * the reason). An export with it fails with "Cannot convert argument to a ByteString", which names no header (#1803).
 */
export function unsendableHeader(text: string): { line: number; name: string; character: number } | null {
  for (const [index, line] of text.split('\n').entries()) {
    const read = parseLine(line, ':')
    if (!read) continue
    const character = isValidHeaderName(read[0]) ? unsendableHeaderCharacter(read[1]) : 0
    if (character !== null) return { line: index + 1, name: read[0], character }
  }
  return null
}

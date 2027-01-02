/** The names of the files attached to another one, such as an email or a PDF. They come from outside, and each one is there once. */
import { withoutAddresses } from './email-addresses.ts'
import { FILE_NAME_MAX_CHARS, numberedName } from './names.ts'

/** As a file here may have it. */
function nameOf(given: string, contentType: string | null, number: number): string {
  const name = given
    .toWellFormed()
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .replace(/[/\\]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
  const known = withoutAddresses(name)
  if (known && known === known.trim() && known.length <= FILE_NAME_MAX_CHARS && known !== '.' && known !== '..') return known
  return contentType === 'message/rfc822' ? `Message ${number}.eml` : `Attachment ${number}`
}

/** One after the other, in the order of the file to which they are attached. */
export class AttachedNames {
  private readonly all = new Set<string>()

  next(given: string, contentType: string | null = null): string {
    const first = nameOf(given, contentType, this.all.size + 1)
    let name = first
    for (let n = 2; this.all.has(name); n++) name = numberedName(first, n)
    this.all.add(name)
    return name
  }
}

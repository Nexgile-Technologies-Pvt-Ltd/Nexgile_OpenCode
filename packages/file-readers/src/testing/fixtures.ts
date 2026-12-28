/**
 * The fixtures of the readers by their name, and the text that each one has to have, in Specs and for an agent of the Runtime (#2024):
 * `fixtures/texts.json` holds the digest of the Markdown. Both products test their own way of reading against it.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ReadableContentType } from '../file-types.ts'
import { openFile, readableFile } from '../read-file.ts'
import { WholeText } from '../whole.ts'

export const FIXTURES = join(import.meta.dir, '../__tests__/fixtures')
export const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(join(FIXTURES, name)))

const TYPES: Readonly<Record<string, ReadableContentType>> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pdf: 'application/pdf', html: 'text/html', csv: 'text/csv', md: 'text/markdown', txt: 'text/plain', vtt: 'text/vtt', srt: 'application/x-subrip',
  vsdx: 'application/vnd.ms-visio.drawing.main+xml', drawio: 'application/vnd.jgraph.mxfile',
}
export const typeOfFixture = (name: string): ReadableContentType | null => TYPES[name.slice(name.lastIndexOf('.') + 1)] ?? null

/** Every fixture that a reader takes as it is. Those of old offices need LibreOffice, and those with a password the password. */
export const READ_FIXTURES: readonly string[] = ['', 'scans/'].flatMap((folder) => readdirSync(join(FIXTURES, folder)).filter((name) => typeOfFixture(name) !== null).map((name) => folder + name)).sort()

/** The text of a file as both products get it, before either does anything of its own with it. */
export async function markdownOf(file: Uint8Array, type: ReadableContentType): Promise<string> {
  const { bytes, contentType } = await readableFile(file, type)
  const whole = new WholeText()
  for await (const part of (await openFile(bytes, contentType, { attachments: { typeOf: () => null, max: 0 } })).parts(1)) if (part) whole.add(part)
  return whole.markdown
}

export const digestOf = (text: string): string => new Bun.CryptoHasher('sha256').update(text).digest('hex')
export const textsOfFixtures = (): Record<string, string> => JSON.parse(readFileSync(join(FIXTURES, 'texts.json'), 'utf8')) as Record<string, string>

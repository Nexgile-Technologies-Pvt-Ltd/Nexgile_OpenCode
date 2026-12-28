/** Files that are no archive: what they are, so that a page can say what to do with them. */

export type OtherKind = 'bpmn' | 'dmn' | 'xml' | 'json' | 'yaml' | 'code' | 'text' | 'pdf' | 'office' | 'picture' | 'archive' | 'unknown'

const ENDS: ReadonlyArray<readonly [RegExp, OtherKind]> = [
  [/\.ya?ml$/i, 'yaml'],
  [/\.json$/i, 'json'],
  [/\.(?:py|ts|tsx|js|mjs|java|cs|go|rb|ipynb)$/i, 'code'],
  [/\.(?:md|txt|csv|rtf|html?)$/i, 'text'],
  [/\.(?:docx?|xlsx?|pptx?|vsdx?|odt|ods|odp)$/i, 'office'],
  [/\.(?:png|jpe?g|gif|webp|svg|bmp|tiff?)$/i, 'picture'],
  [/\.(?:7z|rar|bz2|tbz2?|xz|txz|zst|lz)$/i, 'archive'],
]
const BEGINS: ReadonlyArray<readonly [readonly number[], OtherKind]> = [
  [[0x25, 0x50, 0x44, 0x46], 'pdf'],
  [[0xd0, 0xcf, 0x11, 0xe0], 'office'],
  [[0x89, 0x50, 0x4e, 0x47], 'picture'],
  [[0xff, 0xd8, 0xff], 'picture'],
  [[0x47, 0x49, 0x46, 0x38], 'picture'],
  [[0x37, 0x7a, 0xbc, 0xaf], 'archive'],
  [[0x52, 0x61, 0x72, 0x21], 'archive'],
  [[0x42, 0x5a, 0x68], 'archive'],
  [[0xfd, 0x37, 0x7a, 0x58], 'archive'],
  [[0x28, 0xb5, 0x2f, 0xfd], 'archive'],
]
/** The first characters of a file, whatever its letters are: enough for the first element and its namespaces. */
const START = 16 * 1024

/** Null: the bytes and the name say nothing. A zip or a tar file is not known here. */
export function otherKindOf(name: string, file: Uint8Array): OtherKind | null {
  for (const [bytes, kind] of BEGINS) if (bytes.every((byte, at) => file[at] === byte)) return kind
  const [one, two] = file
  const wide = one === 0xff && two === 0xfe ? 'utf-16le' : one === 0xfe && two === 0xff ? 'utf-16be' : null
  const start = new TextDecoder(wide ?? 'latin1').decode(file.subarray(0, START)).replace(/^(?:\ufeff|\u00ef\u00bb\u00bf)/, '')
  if (/^\s*<(?:\?xml|!--|[a-z_])/i.test(start)) {
    if (/https?:\/\/www\.omg\.org\/spec\/BPMN\//i.test(start)) return 'bpmn'
    if (/https?:\/\/www\.omg\.org\/spec\/DMN\//i.test(start)) return 'dmn'
    if (/<svg[\s>]/i.test(start)) return 'picture'
    if (/<!doctype html|<html[\s>]/i.test(start)) return 'text'
    return 'xml'
  }
  return ENDS.find(([end]) => end.test(name))?.[1] ?? null
}

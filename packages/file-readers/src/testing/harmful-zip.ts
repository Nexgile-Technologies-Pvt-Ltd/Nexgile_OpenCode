/** Small files made to harm whoever unpacks them, for tests: written part by part, because no program makes one. */
import { constants, deflateRawSync } from 'node:zlib'

export interface HarmfulPart {
  name: string
  /** Its content: `piece` as often as `times` says, between `before` and `after`. */
  before?: string
  piece?: string
  times?: number
  after?: string
  /** What the zip's directory says of its size, when it lies. */
  says?: number
}

const bytesOf = (text: string) => new TextEncoder().encode(text)

/** Packs a repeated piece without ever holding what it unpacks to. */
function packed({ before = '', piece = '', times = 0, after = '' }: HarmfulPart): { bytes: Buffer; size: number } {
  const each = piece === '' ? 0 : Math.max(1, Math.floor(1_000_000 / piece.length))
  const [block, count] = [piece.repeat(each), each === 0 ? 0 : Math.ceil(times / each)]
  const flush = { finishFlush: constants.Z_FULL_FLUSH }
  const one = deflateRawSync(bytesOf(block), flush)
  return { bytes: Buffer.concat([deflateRawSync(bytesOf(before), flush), ...Array.from({ length: count }, () => one), deflateRawSync(bytesOf(after))]), size: before.length + block.length * count + after.length }
}

/** A zip whose parts can unpack to gigabytes, and whose directory can lie about it. */
export function harmfulZip(parts: readonly HarmfulPart[]): Uint8Array {
  const [files, directory]: [Buffer[], Buffer[]] = [[], []]
  let at = 0
  for (const part of parts) {
    const { bytes, size } = packed(part)
    const name = Buffer.from(part.name)
    const fields = (length: number, from: number) => {
      const head = Buffer.alloc(length)
      head.writeUInt16LE(20, from)
      head.writeUInt16LE(8, from + 4)
      head.writeUInt32LE(bytes.length, from + 14)
      head.writeUInt32LE(part.says ?? size, from + 18)
      head.writeUInt16LE(name.length, from + 22)
      return head
    }
    const own = fields(30, 4)
    own.writeUInt32LE(0x04034b50, 0)
    const entry = fields(46, 6)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt32LE(at, 42)
    files.push(own, name, bytes)
    directory.push(entry, name)
    at += own.length + name.length + bytes.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(parts.length, 8)
  end.writeUInt16LE(parts.length, 10)
  end.writeUInt32LE(directory.reduce((sum, b) => sum + b.length, 0), 12)
  end.writeUInt32LE(at, 16)
  return new Uint8Array(Buffer.concat([...files, ...directory, end]))
}

const KIND = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const relations = (inside: string) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inside}</Relationships>`
const HEAD = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>`
const FOOT = '</sheetData></worksheet>'
/** Cells with their text in them. */
export const words = (...cells: string[]) => cells.map((cell) => `<c t="inlineStr"><is><t>${cell}</t></is></c>`).join('')
/** The heading of a table of results. */
export const TITLES = `<row r="1">${words('case', 'result')}</row>`

/** A workbook with one part that `sheets` sheets are made of. */
export function harmfulWorkbook(sheet: Omit<HarmfulPart, 'name'>, { sheets = 1, strings, others = [] }: { sheets?: number; strings?: Omit<HarmfulPart, 'name'>; others?: HarmfulPart[] } = {}): Uint8Array {
  const each = Array.from({ length: sheets }, (_, i) => i)
  return harmfulZip([
    { name: '_rels/.rels', before: relations(`<Relationship Id="a" Type="${KIND}/officeDocument" Target="xl/workbook.xml"/>`) },
    { name: 'xl/workbook.xml', before: `<workbook xmlns:r="${KIND}"><sheets>${each.map((i) => `<sheet name="S${i}" sheetId="${i + 1}" r:id="r${i}"/>`).join('')}</sheets></workbook>` },
    {
      name: 'xl/_rels/workbook.xml.rels',
      before: relations(`${each.map((i) => `<Relationship Id="r${i}" Type="${KIND}/worksheet" Target="sheet.xml"/>`).join('')}${strings ? `<Relationship Id="s" Type="${KIND}/sharedStrings" Target="sharedStrings.xml"/>` : ''}`),
    },
    { name: 'xl/sheet.xml', ...sheet, before: `${HEAD}${sheet.before ?? ''}`, after: `${sheet.after ?? ''}${FOOT}` },
    ...(strings ? [{ name: 'xl/sharedStrings.xml', ...strings, before: `<sst>${strings.before ?? ''}`, after: `${strings.after ?? ''}</sst>` }] : []),
    ...others,
  ])
}

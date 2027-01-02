/** PDF files with letters in fonts of signs, as Word, a browser and other programs write them. */

export interface Piece {
  text: string
  /** The name of the font. Without one Helvetica. */
  font?: string
  /**
   * How the file says which letters these are. `letters`: as in Helvetica, so that a tick is "ü". `numbers`: with a table, which gives a tick the
   * number U+F0FC. `silent`: not at all, as Word does it. `known`: it is one of the fonts that every program has, such as ZapfDingbats.
   */
  says?: 'letters' | 'numbers' | 'silent' | 'known'
  /** The shapes of the font are not in the file. */
  isMissing?: boolean
  /** The sign that is meant, where the font has only an empty frame. The file writes it beside the letter. */
  meant?: string
  /** Where it begins, in points from the left. */
  at: number
}

const WIDTH = 7.2
/** A font of our own: one box for every letter, from U+F020 on, as in the fonts of signs of Windows. Made with fontTools. */
const SHAPES = Buffer.from([
  'AAEAAAAKAIAAAwAgT1MvMjEXMpsAAAEoAAAAYGNtYXDwn/NhAAABkAAAAexnbHlmgDyAOgAAA4QAAAA0aGVhZDArkmoAAACsAAAANmhoZWEFegHEAAAA5AAAACRobXR4AooAMgAAAYgAAAAGbG9jYQAaAA0AAAN8AAAABm1heHAABAAGAAAB',
  'CAAAACBuYW1lMRtG0QAAA7gAAABacG9zdAADAAAAAAQUAAAAIAABAAAAAQAAjtmRE18PPPUAAwPoAAAAAOdep2cAAAAA516nZwAyAAACJgK8AAAAAwACAAAAAAAAAAEAAAMg/zgAAAJYADIAMgImAAEAAAAAAAAAAAAAAAAAAAABAAEAAAAC',
  'AAQAAQAAAAAAAgAAAAAAAAAAAAAAAAAAAAAAAwJYAZAABQAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPz8/PwAA8CDw/wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAACWAAyADIAAAAAAAEA',
  'AwAAAAAADAAEAeAAAAAEAAQAAQAA8P///wAA8CD//wAAAAEABAAAAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQAB',
  'AAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEA',
  'AQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQAB',
  'AAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQABAAEAAQAAAA0AGgAAAAEAMgAAAiYCvAADAAAzESERMgH0Arz9RAAAAQAyAAACJgK8AAMAADMRIREy',
  'AfQCvP1EAAAAAAQANgABAAAAAAABAAUAAAABAAAAAAACAAcABQADAAEECQABAAoADAADAAEECQACAA4AFlNpZ25zUmVndWxhcgBTAGkAZwBuAHMAUgBlAGcAdQBsAGEAcgAAAAMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
].join(''), 'base64').toString('latin1')
/** The pieces that stand beside each other in a line, from `at` on. */
export const beside = (at: number, ...pieces: ReadonlyArray<Omit<Piece, 'at'>>): Piece[] =>
  pieces.map((piece, i) => ({ ...piece, at: at + pieces.slice(0, i).reduce((sum, { text }) => sum + text.length * WIDTH, 0) }))

const hex = (number: number, digits: number): string => number.toString(16).padStart(digits, '0')
const table = (): string => {
  const means = Array.from({ length: 224 }, (_, i) => `<${hex(32 + i, 2)}> <${hex(0xf020 + i, 4)}>`)
  const blocks = [means.slice(0, 100), means.slice(100, 200), means.slice(200)].map((some) => `${some.length} beginbfchar\n${some.join('\n')}\nendbfchar`)
  return `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Own def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange\n${blocks.join('\n')}\nendcmap end end`
}

/** `pages`: the lines of each page. `isGroup`: they stand in a group on the page, as programs for drawing write them. */
export function signsPdf(pages: ReadonlyArray<ReadonlyArray<readonly Piece[]>>, { isGroup = false } = {}): Uint8Array {
  const stream = (text: string, more = ''): string => `<< /Length ${text.length} ${more} >>\nstream\n${text}\nendstream`
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', stream(table()), stream(SHAPES, `/Length1 ${SHAPES.length}`)]
  const add = (body: string): number => objects.push(body)
  const fonts = new Map<string, { name: string; object: number }>()
  const fontOf = ({ font = 'Helvetica', says = 'letters', isMissing = font === 'Helvetica' }: Piece): string => {
    const key = `${font} ${says} ${isMissing}`
    const before = fonts.get(key)
    if (before) return before.name
    const name = `F${fonts.size}`
    if (says === 'known') {
      fonts.set(key, { name, object: add(`<< /Type /Font /Subtype /Type1 /BaseFont /${font} >>`) })
      return name
    }
    const described = add(`<< /Type /FontDescriptor /FontName /${font} /Flags ${says === 'letters' ? 32 : 4} /FontBBox [0 -200 1000 800] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 ${isMissing ? '' : '/FontFile2 4 0 R'} >>`)
    const more = { letters: '/Encoding /WinAnsiEncoding', numbers: '/ToUnicode 3 0 R', silent: '' }[says]
    const object = add(`<< /Type /Font /Subtype /TrueType /BaseFont /${font} /FirstChar 32 /LastChar 255 /Widths [${'600 '.repeat(224)}] /FontDescriptor ${described} 0 R ${more} >>`)
    fonts.set(key, { name, object })
    return name
  }
  const kids = pages.map((lines) => {
    const words = lines.flatMap((line, i) => line.map((piece) => {
      const drawn = `BT /${fontOf(piece)} 12 Tf 1 0 0 1 ${piece.at.toFixed(1)} ${780 - 20 * i} Tm <${Buffer.from(piece.text, 'latin1').toString('hex')}> Tj ET`
      return piece.meant ? `/Span << /ActualText <FEFF${hex(piece.meant.charCodeAt(0), 4)}> >> BDC ${drawn} EMC` : drawn
    }))
    const own = `/Resources << /Font << ${[...fonts.values()].map(({ name, object }) => `/${name} ${object} 0 R`).join(' ')} >> >>`
    const text = add(stream(words.join('\n'), isGroup ? `/Type /XObject /Subtype /Form /BBox [0 0 595 842] ${own}` : ''))
    const content = isGroup ? add(stream('/Group Do')) : text
    return add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] ${isGroup ? `/Resources << /XObject << /Group ${text} 0 R >> >>` : own} /Contents ${content} 0 R >>`)
  })
  objects[1] = `<< /Type /Pages /Kids [${kids.map((kid) => `${kid} 0 R`).join(' ')}] /Count ${kids.length} >>`
  let out = '%PDF-1.4\n'
  const starts = objects.map((body, i) => {
    const at = out.length
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
    return at
  })
  const end = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${end}\n%%EOF\n`
  return new Uint8Array(Buffer.from(out, 'latin1'))
}

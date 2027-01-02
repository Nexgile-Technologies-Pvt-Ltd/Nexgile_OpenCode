import { describe, expect, test } from 'bun:test'
import { entriesOf, isDangerous, kindOfBytes, kindOfFile, plainType, takesType, TYPES, wordsOfTypes } from '../index.ts'
import { compound, joined, JPEG, LOCKED_PDF, MADE_UP, PDF, PNG, zipOf } from './made-up-files.ts'

const typeOf = async (bytes: Uint8Array, name = 'x.bin') => (await kindOfBytes(bytes, name)).type

describe('the kind of a file', () => {
  test('there are 60 of them, and each name lies', () => {
    expect(MADE_UP).toHaveLength(60)
  })
  test.each(MADE_UP.map((one, index) => [`${index + 1}: ${one.name} is ${one.type}`, one] as const))('%s', async (_, { name, bytes, type }) => {
    expect(await kindOfBytes(bytes, name)).toMatchObject({ type, also: null })
  })

  test('two kinds at once are said', async () => {
    const zip = zipOf({ 'a.txt': 'Hello' })
    expect(await kindOfBytes(joined(PNG, zip))).toMatchObject({ type: 'image/png', also: TYPES.zip })
    expect(await kindOfBytes(joined(PDF, zip))).toMatchObject({ type: TYPES.pdf, also: TYPES.zip })
    expect(await kindOfBytes(joined('Hello\n', zip))).toMatchObject({ also: TYPES.zip })
    expect(await kindOfBytes(joined(JPEG.slice(0, 30), PDF))).toMatchObject({ type: 'image/jpeg', also: TYPES.pdf })
    expect(await kindOfBytes(joined('<html><script>1</script>', PDF))).toMatchObject({ type: TYPES.pdf, also: TYPES.html })
  })
  test('a program that unpacks itself is a program, and nothing else', async () => {
    expect(await kindOfBytes(joined('MZ', new Uint8Array(60), zipOf({ 'a.txt': 'Hello' })))).toEqual({ type: TYPES.program, also: null, hasPassword: false })
  })
  test('the end of an archive inside of a text is none', async () => {
    expect(await kindOfBytes(joined(PNG, 'PK', [5, 6], new Uint8Array(18), 'more'))).toMatchObject({ type: 'image/png', also: null })
  })

  test('a password is seen', async () => {
    expect((await kindOfBytes(joined(LOCKED_PDF))).hasPassword).toBe(true)
    expect((await kindOfBytes(joined(PDF))).hasPassword).toBe(false)
    expect(await kindOfBytes(compound(['EncryptionInfo', 'EncryptedPackage']), 'table.xlsx')).toEqual({ type: TYPES.xlsx, also: null, hasPassword: true })
    expect((await kindOfBytes(compound(['EncryptionInfo', 'EncryptedPackage']), 'table.exe')).type).toBe('application/x-ole-storage')
    const locked = zipOf({ 'a.txt': 'Hello' })
    // the mark of a password stands in the list, at the ninth byte of the entry
    const list = locked.findIndex((_, at) => locked[at] === 0x50 && locked[at + 1] === 0x4b && locked[at + 2] === 1 && locked[at + 3] === 2)
    locked[list + 8]! |= 1
    expect(await kindOfBytes(locked)).toEqual({ type: TYPES.zip, also: null, hasPassword: true })
  })

  test('a table with separators and ends of lines inside of its cells', async () => {
    expect(await typeOf(joined('Zone;Street;Fee\n1;"Main Street 5; yard";12,50\n2;;8,00\n3;"Market 1\nback ""house""";"9,90"\n'))).toBe(TYPES.csv)
    expect(await typeOf(joined(`a,b\n${'1,2\n'.repeat(30_000)}1`))).toBe(TYPES.csv)
    expect(await typeOf(joined('Dear all, hello\nsee you\n'))).toBe(TYPES.text)
  })

  test('an Office file whose folders are written with another sign, and a macro in it', async () => {
    const parts = { '[Content_Types].xml': '<Types/>', 'xl\\workbook.xml': '<a/>' }
    expect(await typeOf(zipOf(parts))).toBe(TYPES.xlsx)
    expect(await typeOf(zipOf({ ...parts, 'xl\\vbaProject.bin': 'macro' }))).toBe(TYPES.xlsm)
  })

  test('a table or a text that Office of 2003 saved as one XML', async () => {
    const SHEET = 'urn:schemas-microsoft-com:office:spreadsheet'
    const head = '<?xml version="1.0"?>\n<?mso-application progid="Excel.Sheet"?>\n'
    expect(await kindOfBytes(joined(`${head}<Workbook xmlns="${SHEET}" xmlns:ss="${SHEET}"><Worksheet/></Workbook>`), 'prices.xls')).toMatchObject({ type: TYPES.xls })
    expect(await typeOf(joined(`<?xml version="1.0"?><!-- made on Monday --><ss:Workbook\n xmlns:ss="${SHEET}"/>`))).toBe(TYPES.xls)
    expect(await typeOf(joined('<?xml version="1.0"?><Workbook xmlns="urn:hill.test:books"/>'))).toBe(TYPES.xml)
    const word = (more: string) => joined(`<?xml version="1.0"?><w:wordDocument xmlns:w="http://schemas.microsoft.com/office/word/2003/wordml"${more}><w:body/></w:wordDocument>`)
    expect(await typeOf(word(' w:macrosPresent="no"'))).toBe(TYPES.doc)
    expect(await typeOf(word(' w:macrosPresent="yes"'))).toBe(TYPES.docm)
  })

  test('nothing, one byte and broken ends make no trouble', async () => {
    expect(await typeOf(new Uint8Array())).toBe(TYPES.text)
    for (const { bytes } of MADE_UP) {
      for (const length of [1, 2, 3, 4, 8, 12, 25, 30, Math.floor(bytes.length / 2), bytes.length - 1]) expect(typeof (await typeOf(bytes.slice(0, length)))).toBe('string')
      // every byte once another one: whatever comes, there is an answer
      for (let at = 0; at < Math.min(bytes.length, 200); at += 7) expect(typeof (await typeOf(bytes.with(at, bytes[at]! ^ 0xff)))).toBe('string')
    }
  })

  test('a circle in the list of an old file has an end', async () => {
    const bytes = compound(['a', 'b', 'c', 'd', 'e'])
    new DataView(bytes.buffer).setUint32(512 + 4, 1, true)
    expect(await typeOf(bytes)).toBe('application/x-ole-storage')
  })

  test('of a large file only the parts are read that are needed', async () => {
    let read = 0
    const zip = zipOf({ '[Content_Types].xml': '<Types/>', 'xl/workbook.xml': '<a/>' })
    const size = 50_000_000
    // the archive stands at the end, and in front of it one long file that nobody looks into
    const bytes = new Uint8Array(size)
    bytes.set(zip.subarray(0, 4))
    bytes.set(zip, size - zip.length)
    const file = { size, read: async (from: number, to: number) => ((read += to - from), bytes.subarray(from, to)) }
    expect((await kindOfFile(file)).type).toBe(TYPES.xlsx)
    expect(read).toBeLessThan(200_000)
  })

  test('a workbook of a program that writes the end for large archives behind a small one too', async () => {
    const zip = zipOf({ '[Content_Types].xml': '<Types/>', 'xl/workbook.xml': '<a/>' })
    const end = zip.length - 22
    const own = new DataView(zip.buffer, zip.byteOffset)
    const long = new DataView(new ArrayBuffer(76))
    for (const [at, value] of [[0, 0x06064b50], [4, 44], [24, 2], [32, 2], [40, own.getUint32(end + 12, true)], [48, own.getUint32(end + 16, true)], [56, 0x07064b50], [64, end]] as const) long.setUint32(at, value, true)
    expect(await typeOf(joined(zip.subarray(0, end), new Uint8Array(long.buffer), zip.subarray(end)))).toBe(TYPES.xlsx)
  })

  test('a list that says it is larger than the file is none', async () => {
    const zip = zipOf({ 'a.txt': 'Hello' })
    new DataView(zip.buffer, zip.byteOffset).setUint32(zip.length - 10, 0x7fffffff, true)
    expect(await entriesOf({ size: zip.length, read: async (from, to) => zip.subarray(from, to) }, zip)).toBeNull()
    expect(await typeOf(zip)).toBe(TYPES.zip)
  })
})

describe('what a field takes', () => {
  test('without kinds, all but programs', () => {
    for (const type of [TYPES.pdf, 'image/png', TYPES.zip, TYPES.unknown, TYPES.html]) expect(takesType(undefined, type)).toBe(true)
    for (const type of [TYPES.program, TYPES.docm, TYPES.xlsm, TYPES.pptm]) expect([isDangerous(type), takesType(undefined, type), takesType(['*/*'], type)]).toEqual([true, false, false])
    expect(takesType([TYPES.xlsm], TYPES.xlsm)).toBe(true)
  })
  test('with kinds, only these, by every name that people write for them', () => {
    expect(takesType(['application/pdf'], 'image/png')).toBe(false)
    expect(takesType(['image/*'], 'image/png')).toBe(true)
    expect(takesType(['image/jpg'], 'image/jpeg')).toBe(true)
    expect(takesType(['Application/PDF; version=1'], TYPES.pdf)).toBe(true)
    expect(takesType(['application/x-zip-compressed'], TYPES.zip)).toBe(true)
    expect(takesType(['text/plain'], TYPES.csv)).toBe(true)
    expect(takesType(['text/plain'], TYPES.html)).toBe(false)
    expect(takesType(['text/csv'], TYPES.text)).toBe(false)
  })
  test('a drawing with programs in it is no picture', () => {
    expect(takesType(['image/*'], TYPES.svg)).toBe(false)
    expect(takesType(['image/svg+xml'], TYPES.svg)).toBe(true)
  })
  test('a person reads words, each once', () => {
    expect(wordsOfTypes([TYPES.pdf, 'image/png', 'image/*', TYPES.xlsx, TYPES.xls])).toEqual(['pdf', 'picture', 'excel'])
    expect(wordsOfTypes(['application/x-7z-compressed', 'message/rfc822', 'audio/*', 'video/mp4', 'text/html'])).toEqual([{ type: 'application/x-7z-compressed' }, 'email', 'sound', 'film', 'web'])
    expect(plainType('IMAGE/HEIF')).toBe('image/heic')
  })
})

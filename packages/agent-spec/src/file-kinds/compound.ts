/** Files of old offices, and emails that Outlook has saved: a small file system in one file, whose list of names says what is in it. */
import type { FoundKind, Readable } from './look.ts'
import { TYPES } from './types.ts'

/** The list of names has 128 bytes for each. More than these nobody needs to know the kind. */
const MOST_SECTORS = 64
const END = 0xfffffffa
/** The package of an installer of Windows, by the number of its kind. */
const INSTALLER = '84100c0000000000c000000000000046'

const FOUND: ReadonlyArray<[name: string, type: string]> = [
  ['WordDocument', TYPES.doc], ['Workbook', TYPES.xls], ['Book', TYPES.xls], ['PowerPoint Document', TYPES.ppt], ['__properties_version1.0', TYPES.msg],
]
/** With a password, the new kinds of office files stand in such a file too. Nobody sees which one of them it is, so there the name says it. */
const LOCKED = 'EncryptedPackage'
const BY_NAME: ReadonlyArray<[RegExp, string]> = [[/\.docx$/i, TYPES.docx], [/\.xlsx$/i, TYPES.xlsx], [/\.pptx$/i, TYPES.pptx]]

export async function compoundType(file: Readable, name: string): Promise<FoundKind> {
  const names = await namesIn(file)
  const has = (name: string): boolean => names.list.includes(name)
  const of = (type: string, hasPassword = false): FoundKind => ({ type, also: null, hasPassword })
  if (names.kind === INSTALLER) return of(TYPES.program)
  if (has(LOCKED)) return of(BY_NAME.find(([ending]) => ending.test(name))?.[1] ?? 'application/x-ole-storage', true)
  const found = FOUND.find(([name]) => has(name))?.[1] ?? 'application/x-ole-storage'
  // a macro of an old file lies in one of these folders
  if (found !== TYPES.msg && (has('Macros') || has('_VBA_PROJECT_CUR') || has('VBA') || has('_VBA_PROJECT'))) return of(found === TYPES.xls ? TYPES.xlsm : found === TYPES.ppt ? TYPES.pptm : TYPES.docm)
  return of(found)
}

async function namesIn(file: Readable): Promise<{ list: string[]; kind: string }> {
  const head = await file.read(0, 512)
  const nothing = { list: [], kind: '' }
  if (head.length < 512) return nothing
  const at = (bytes: Uint8Array, place: number): number => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(place, true)
  const shift = head[30]!
  if (shift !== 9 && shift !== 12) return nothing
  const bytes = 1 << shift
  const sector = (number: number): Promise<Uint8Array> => file.read((number + 1) * bytes, (number + 2) * bytes)
  const [list, seen]: [string[], Set<number>] = [[], new Set()]
  let kind = ''
  for (let number = at(head, 48); number < END && !seen.has(number) && seen.size < MOST_SECTORS; ) {
    seen.add(number)
    const names = await sector(number)
    if (names.length < bytes) break
    for (let place = 0; place + 128 <= names.length; place += 128) {
      const length = names[place + 64]! | (names[place + 65]! << 8)
      if (length < 2 || length > 64) continue
      list.push(new TextDecoder('utf-16le').decode(names.subarray(place, place + length - 2)))
      if (names[place + 66] === 5) kind = [...names.subarray(place + 80, place + 96)].map((one) => one.toString(16).padStart(2, '0')).join('')
    }
    // which sector comes next stands in the table of sectors, whose first 109 parts are named in the head
    const perTable = bytes / 4
    const table = Math.floor(number / perTable)
    if (table >= 109) break
    const next = await sector(at(head, 76 + table * 4))
    if (next.length < bytes) break
    number = at(next, (number % perTable) * 4)
  }
  return { list, kind }
}

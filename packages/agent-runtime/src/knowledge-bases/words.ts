/** What people read about a document of a base: what it is called when nobody has said so, and why nobody could read it. */
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { formOf, readerTypeOf, WHY_UNREADABLE } from '../documents/index.ts'
import { whyRefused } from '../files/index.ts'

const FILE_WHY = ['virus', 'two_kinds', 'changed', 'not_looked_at', 'not_taken', 'lost'] as const
type FileWhy = (typeof FILE_WHY)[number]
/** Why a document of a base could not be read, for whoever brought it. */
export const whyNotRead = (why: string): string =>
  Object.hasOwn(WHY_UNREADABLE, why) ? WHY_UNREADABLE[why as keyof typeof WHY_UNREADABLE] : (FILE_WHY as readonly string[]).includes(why) ? whyRefused({ why: why as FileWhy, finding: why === 'virus' ? 'a virus' : null }) : 'It could not be read.'

/** The title of a document that nobody has given one: the name of its file, without what says the kind of it. */
export const titleOf = (fileName: string): string => (formOf(fileName) === null && readerTypeOf({ name: fileName, type: TYPES.unknown }) === null ? fileName : fileName.replace(/\.[A-Za-z0-9]+$/, '')).trim() || fileName

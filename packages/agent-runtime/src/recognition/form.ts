import { plainType } from '@nexgile/agent-spec/file-kinds'
import { mediaTypeOf } from '@nexgile/agent-spec/schema'
import { PICTURE_TYPES } from '@nexgile/text-recognition/picture'
import type { FileRow } from '../store/index.ts'
import type { PageForm } from './draw.ts'

/** How a page of a file is drawn. Null: nothing here draws it, or somebody made it up for a try, and only its text is there. */
export function formOfFile({ told, type, name }: Pick<FileRow, 'told' | 'type' | 'name'>): PageForm | null {
  if (told !== null) return null
  const kind = plainType(type)
  const known = kind === 'application/octet-stream' ? mediaTypeOf(name) : kind
  return known === 'application/pdf' ? 'pdf' : PICTURE_TYPES.includes(known) ? 'picture' : null
}

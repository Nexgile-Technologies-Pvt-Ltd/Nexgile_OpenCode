import type { CompanyNotes } from '@nexgile/platform-client'
import { useAnswer, type Read } from '../../cloud/use-answer'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import type { NotesClient } from './words'

/** More than these are a list of their own. */
export const SHOWN = 10
const REREAD_MS = 15_000

/** The notes and terms about the same word as an entry. `name`: `word/active-customer`. Null: nothing is asked. */
export function useNotesOf(client: NotesClient | null, orgId: string, name: string | null): Read<CompanyNotes> {
  const read = useAnswer(client === null || name === null ? null : `${orgId} ${name}`, (signal) => client!.call('companyMapNotes.list', { params: { orgId }, query: { entry: name!, limit: SHOWN } }, { signal }))
  usePeriodicRefresh(() => { if (client !== null && name !== null && !read.reading) read.again() }, REREAD_MS)
  return read
}

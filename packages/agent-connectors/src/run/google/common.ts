/** What the functions for Google Workspace share. */
import type { JsonObject } from '../../json.ts'
import { type Asks, got, type Query } from '../asking.ts'

/** All entries of a list with pages, until there are `most` of them. */
export async function listed<One>(parts: Asks, path: string, list: string, most: number, { query = {}, page = 100, ...more }: { at?: string; values?: JsonObject; query?: Query; page?: number } = {}): Promise<{ all: One[]; more: boolean; last: JsonObject }> {
  const all: One[] = []
  for (let pageToken: string | undefined; ; ) {
    const answer = (await got(parts, path, { ...more, query: { ...query, [SIZES[list] ?? 'pageSize']: Math.min(page, most - all.length), pageToken } })) as JsonObject
    all.push(...((answer[list] as One[] | undefined) ?? []))
    pageToken = (answer.nextPageToken as string | undefined) || undefined
    if (pageToken === undefined || all.length >= most) return { all: all.slice(0, most), more: pageToken !== undefined || all.length > most, last: answer }
  }
}
/** Gmail and the calendar have another name for the size of a page than the others. */
const SIZES: Readonly<Record<string, string>> = { messages: 'maxResults', drafts: 'maxResults', items: 'maxResults' }

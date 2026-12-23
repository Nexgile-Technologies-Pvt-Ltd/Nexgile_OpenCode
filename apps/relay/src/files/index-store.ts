/**
 * SRC-10 (#913): what the relay remembers of a file share, in one small database beside its key.
 *
 * - **Which file is which.** A file has an id that it keeps. The id comes from its path; when a file with the same number of the file
 *   system (the file's own id, which Windows and most servers have) turns up at another path and nothing is at the old one, it was
 *   renamed or moved, and keeps the id. When a file is replaced at its path, as Word does with each save, the path keeps it, and
 *   the file that was there before is a new one wherever it went.
 * - **Which groups were made of others** because of a denial (access.ts), by their id.
 *
 * It holds paths, so it never leaves the computer. When it is lost, files that were never renamed get the same ids again.
 */
import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import type { But, Lists } from './access.ts'

export interface Seen {
  path: string
  /** The file system's own id of the file; null when it has none. */
  number: string | null
}

const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 40)

export class FileIndex {
  private readonly db: Database

  constructor(path: string) {
    this.db = new Database(path, { create: true, strict: true })
    this.db.run('pragma journal_mode = wal')
    this.db.run('pragma synchronous = normal')
    this.db.run('create table if not exists files (source text not null, id text not null, path text not null, number text, seen integer not null, primary key (source, id)) without rowid')
    this.db.run('create unique index if not exists files_path on files (source, path)')
    this.db.run('create index if not exists files_number on files (source, number)')
    // `seen` and `began` count up; a listing is of no use to another one that is under way at the same time
    this.db.run('create table if not exists listings (source text not null, id text not null, began integer not null, primary key (source, id)) without rowid')
    this.db.run('create table if not exists groups (id text primary key, definition text not null) without rowid')
  }

  close(): void {
    this.db.close()
  }

  /** The number of what comes next: greater than all before. */
  private next(source: string): number {
    const row = this.db.query<{ n: number }, { source: string }>('select max(coalesce((select max(seen) from files where source = $source), 0), coalesce((select max(began) from listings where source = $source), 0)) + 1 as n').get({ source })
    return row!.n
  }

  /** A listing begins; `keepOnly` ends it. One that never ended is forgotten once there are twenty newer ones. */
  begin(source: string, listing: string): void {
    this.db.transaction(() => {
      this.db.query('insert into listings (source, id, began) values ($source, $listing, $began) on conflict (source, id) do update set began = excluded.began').run({ source, listing, began: this.next(source) })
      this.db.query('delete from listings where source = $source and id not in (select id from listings where source = $source order by began desc limit 20)').run({ source })
    })()
  }

  /** The ids of these files, in their order. `cameFrom`: whether this file was at that path before, and left it. */
  async idsOf(source: string, files: readonly Seen[], cameFrom: (file: Seen, path: string) => Promise<boolean>): Promise<string[]> {
    const byPath = this.db.query<{ id: string }, { source: string; path: string }>('select id from files where source = $source and path = $path')
    const byNumber = this.db.query<{ id: string; path: string }, { source: string; number: string }>('select id, path from files where source = $source and number = $number')
    const known = files.map(({ path }) => byPath.get({ source, path })?.id ?? null)
    // looked at before anything is written, because it asks the file server
    const moved = await Promise.all(
      files.map(async (file, i) => {
        if (known[i] !== null || file.number === null) return null
        for (const row of byNumber.all({ source, number: file.number })) if (await cameFrom(file, row.path)) return row.id
        return null
      }),
    )
    const store = this.db.query('insert into files (source, id, path, number, seen) values ($source, $id, $path, $number, $seen) on conflict (source, id) do update set path = excluded.path, number = excluded.number, seen = excluded.seen')
    const taken = this.db.query<{ path: string }, { source: string; id: string }>('select path from files where source = $source and id = $id')
    const given = new Set(known.filter((id) => id !== null))
    return this.db.transaction(() => {
      const seen = this.next(source)
      return files.map(({ path, number }, i) => {
        let id = known[i] ?? (moved[i] && !given.has(moved[i]) ? moved[i] : null)
        // the id of this path can be with a file that was here before and was renamed
        for (let n = 0; id === null; n++) {
          const next = hashOf(n === 0 ? path : `${path}\0${n}`)
          if (!given.has(next) && !taken.get({ source, id: next })) id = next
        }
        given.add(id)
        store.run({ source, id, path, number, seen })
        return id
      })
    })()
  }

  pathOf(source: string, id: string): string | null {
    return this.db.query<{ path: string }, { source: string; id: string }>('select path from files where source = $source and id = $id').get({ source, id })?.path ?? null
  }

  count(source: string): number {
    return this.db.query<{ n: number }, { source: string }>('select count(*) as n from files where source = $source').get({ source })!.n
  }

  /** The list is complete: what nobody saw since it began is forgotten. */
  keepOnly(source: string, listing: string): void {
    this.db.transaction(() => {
      this.db.query('delete from files where source = $source and seen < (select began from listings where source = $source and id = $listing)').run({ source, listing })
      this.db.query('delete from listings where source = $source and id = $listing').run({ source, listing })
    })()
  }

  readonly lists: Lists = {
    idOf: (but: But) => {
      const definition = JSON.stringify([but.of, but.but])
      const id = `but:${hashOf(definition)}`
      this.db.query('insert into groups (id, definition) values ($id, $definition) on conflict do nothing').run({ id, definition })
      return id
    },
    find: (id: string) => {
      const row = this.db.query<{ definition: string }, { id: string }>('select definition from groups where id = $id').get({ id })
      if (!row) return null
      const [of, but] = JSON.parse(row.definition) as [string, string[]]
      return { of, but }
    },
  }
}

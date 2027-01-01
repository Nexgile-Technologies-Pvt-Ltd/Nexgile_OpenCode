/**
 * Decision tables of a file as tables that somebody has begun (FLW-8): this browser keeps them, and the page of the tables offers them to go on
 * with. No version has one before the person saves it there.
 */
import type { DmnTable } from '@nexgile/agent-spec/dmn'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { serverNow } from '../../server-clock'
import { draftKeeper, type DraftKeeper, type DraftOwner } from '../code/kept-drafts'
import { startsOn } from '../edit/new-things'
import { begunWith } from '../tables/DmnDialog'

/** Asked before anything is made that would then stand there without its tables. */
export async function canKeepTables(owner: DraftOwner, keeper: DraftKeeper = draftKeeper(owner)): Promise<boolean> {
  try {
    await keeper.list()
    return true
  } catch {
    return false
  } finally {
    keeper.close()
  }
}

export async function keepTables(owner: DraftOwner, tables: readonly DmnTable[], { name, files, version }: { /** Of the file. */ name: string; files: PackageFiles; version: number }, keeper: DraftKeeper = draftKeeper(owner)): Promise<void> {
  try {
    const at = serverNow()
    // The first table of the file is the first one that the page offers
    for (const [index, table] of tables.entries()) {
      const { begun: { id, base, table: kept } } = begunWith(table, { name, files, version, day: startsOn(files) })
      await keeper.keep({ id, base, changes: [], table: kept!, at: at - index })
    }
  } finally {
    keeper.close()
  }
}

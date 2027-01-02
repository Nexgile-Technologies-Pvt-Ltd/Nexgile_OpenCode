/**
 * The chats, keys and settings of a desktop app from before its new name. The app copies them into the folder of today at its first start; this program does the
 * same when it is the one that comes first. Without it the folder would count as used from the first command on, and the app would never fetch them either.
 */
import { earlierConfigDir, migrateLegacyConfigDir, type LegacyConfigMigrationOptions } from '@nexgile/shared/config/legacy-config-migration'
import { FailedError } from '../exit-codes'

const MANY = 5

export function takeOverEarlierFolder(options: LegacyConfigMigrationOptions, say: (line: string) => void): void {
  const earlier = earlierConfigDir(options)
  if (earlier === null) return
  say(`Taking over the chats, keys and settings of the earlier app from ${earlier}. This happens once.`)
  const result = migrateLegacyConfigDir(options)
  if (result.status === 'failed') {
    throw new FailedError([
      `They could not be taken over: ${result.error}. Nothing was changed.`,
      `Try again when that is solved. To begin without them, give ${earlier} another name.`,
    ].join('\n'))
  }
  const left = result.leftBehind ?? []
  if (left.length) {
    say(`${left.length === 1 ? 'One file or folder' : `${left.length} files and folders`} could not be read and stayed there:`)
    for (const place of left.slice(0, MANY)) say(`  ${place}`)
    if (left.length > MANY) say(`  and ${left.length - MANY} more`)
  }
  say(`Done. ${earlier} stays as it is. A desktop app from before the new name still works there and not here: update it too.`)
}

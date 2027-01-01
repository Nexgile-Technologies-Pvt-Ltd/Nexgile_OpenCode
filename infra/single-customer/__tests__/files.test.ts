/** CTL-10 (#2390): which files come back after a restore of the database, with a bucket that answers two at a time. */
import { expect, test } from 'bun:test'
import { CopyObjectCommand, DeleteObjectCommand, ListObjectVersionsCommand } from '@aws-sdk/client-s3'
import { filesBack } from '../files.ts'

type One = { Key: string; VersionId: string; LastModified: Date; IsLatest: boolean; mark?: true }
const at = (hour: number) => new Date(Date.UTC(2027, 0, 1, hour))
/** The versions of one file, the newest first, as a bucket lists them. */
const file = (Key: string, ...versions: Array<[hour: number, VersionId: string, mark?: true]>): One[] => versions.map(([hour, VersionId, mark], i) => ({ Key, VersionId, LastModified: at(hour), IsLatest: i === 0, ...(mark ? { mark } : {}) }))

test('what was there at that time is there again, and everything else stays as it is', async () => {
  const all = [
    ...file('a/stays', [8, 's1']), ...file('b/came later', [12, 'l1']), ...file('c/deleted since', [11, 'd2', true], [8, 'd1']), ...file('d/deleted before', [9, 'e2', true], [8, 'e1']),
    ...file('e/written again', [12, 'w2'], [8, 'w1']), ...file('f/deleted and written again', [13, 'x3'], [12, 'x2', true], [8, 'x1']), ...file('g/deleted twice', [13, 'y3', true], [12, 'y2', true], [8, 'y1']),
    ...file('h/came and went', [12, 'z2', true], [11, 'z1']),
  ]
  const done: unknown[] = []
  const bucket = {
    send: async (command: unknown) => {
      if (command instanceof ListObjectVersionsCommand) {
        const from = command.input.VersionIdMarker ? all.findIndex((one) => one.Key === command.input.KeyMarker && one.VersionId === command.input.VersionIdMarker) + 1 : 0
        const page = all.slice(from, from + 2)
        return { Versions: page.filter((one) => !one.mark), DeleteMarkers: page.filter((one) => one.mark), IsTruncated: from + 2 < all.length, NextKeyMarker: page.at(-1)?.Key, NextVersionIdMarker: page.at(-1)?.VersionId }
      }
      if (command instanceof DeleteObjectCommand) done.push(['unmark', command.input.Key, command.input.VersionId])
      if (command instanceof CopyObjectCommand) done.push(['copy', command.input.Key, command.input.CopySource])
      return {}
    },
  }
  expect(await filesBack(bucket as never, 'cowork-objects', at(10).getTime())).toEqual({ looked: 8, back: 4 })
  expect(done).toEqual([
    ['unmark', 'c/deleted since', 'd2'], ['copy', 'e/written again', 'cowork-objects/e/written%20again?versionId=w1'], ['copy', 'f/deleted and written again', 'cowork-objects/f/deleted%20and%20written%20again?versionId=x1'],
    ['unmark', 'g/deleted twice', 'y3'], ['unmark', 'g/deleted twice', 'y2'],
  ])
})

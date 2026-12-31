/**
 * SWI-2 (#2272): the code that speaks with a system is another one than the one that somebody tried it with? Whoever changes it decides, and
 * writes it into `code.ts`: a proof with an account that is real must not stand for code that nobody tried.
 */
import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { TRY_PLACES } from '@nexgile/platform-client'
import { TRY_CODE } from '../code.ts'

const knowledge = join(import.meta.dir, '../../../knowledge')
const root = join(import.meta.dir, '../../../../../..')
const textOf = (file: string) => readFileSync(join(file.startsWith('packages/') ? root : knowledge, file), 'utf8').replaceAll('\r\n', '\n')
const readOf = (files: readonly string[]) => {
  const hash = createHash('sha256')
  // a checkout on Windows may have other line ends
  for (const file of files) hash.update(`${file}\n${textOf(file)}`)
  return hash.digest('hex').slice(0, 16)
}

describe('the code of each connection is the one that was looked at last', () => {
  for (const place of TRY_PLACES) {
    test(place, () => {
      const { files, version, read } = TRY_CODE[place]
      expect(version).toBeGreaterThanOrEqual(1)
      const now = readOf(files)
      if (now !== read) {
        throw new Error(
          `The files that speak with ${place} are other ones than before (${files.join(', ')}). Could the real system answer differently to them: another address, another right, another reading of its answer? ` +
            `Then write version: ${version + 1} and read: '${now}' in connection-tries/code.ts, and the owner is asked to try it again. If not, such as for a comment or a new name, write only read: '${now}'.`,
        )
      }
    })
  }

  test('each file holds the code itself: one that only passes on what stands in a package would never be another one', () => {
    const passesOn = (file: string) => textOf(file).split('\n').every((line) => line.trim() === '' || /^(?:\/\*\*.*\*\/|\/\/.*|export \* from .*)$/.test(line))
    expect(passesOn('connectors/notion-values.ts')).toBe(true)
    expect(TRY_PLACES.flatMap((place) => TRY_CODE[place].files).filter(passesOn)).toEqual([])
  })
})

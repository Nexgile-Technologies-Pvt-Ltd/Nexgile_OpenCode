/** What somebody is told who saves a zip whose folder their computer hides (#2498). */
import { describe, expect, test } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
import { strToU8, zipSync } from 'fflate'
import { en } from '../../__tests__/fixtures'
import { sayIfHidden, topOfZip } from '../hidden-folder'

setupI18n()

const zip = (...paths: string[]) => zipSync(Object.fromEntries(paths.map((path) => [path, strToU8(`${path}\n`.repeat(40))])))
const blob = (...paths: string[]) => new Blob([zip(...paths) as BlobPart])
const SPEC = ['.nexgile/specs/größe/requirements.md', '.nexgile/specs/größe/design.md', '.nexgile/steering/rules.md']

describe('a zip whose files a computer hides', () => {
  test('what stands at its top, read from the file', () => {
    expect(topOfZip(zip(...SPEC))).toEqual(['.nexgile'])
    expect(topOfZip(zip('docs/specs/a.md', '.nexgile/skills/b.md', 'README.md'))).toEqual(['docs', '.nexgile', 'README.md'])
    expect(topOfZip(zip())).toEqual([])
    expect(topOfZip(strToU8('<!doctype html>'))).toEqual([])
    // one that ends in the middle
    expect(topOfZip(zip(...SPEC).subarray(0, 40))).toHaveLength(1)
  })

  describe('whoever saves it', () => {
    const words = async (...given: Parameters<typeof sayIfHidden>) => {
      const said: string[] = []
      await sayIfHidden(given[0], given[1], given[2], (text) => void said.push(text))
      return said
    }

    test('on a Mac and on Linux is told the folder and the keys', async () => {
      expect(await words(blob(...SPEC), '登录.zip', 'mac')).toEqual([en('specs.repo.download.hiddenMac', { file: '登录.zip', folder: '.nexgile' })])
      expect(await words(blob(...SPEC), 'shop.zip', 'linux')).toEqual([en('specs.repo.download.hiddenLinux', { file: 'shop.zip', folder: '.nexgile' })])
    })

    test('is told nothing where the folder is shown, something else lies beside it, or the file is no zip', async () => {
      expect(await words(blob(...SPEC), 'shop.zip', null)).toEqual([])
      expect(await words(blob(...SPEC, 'docs/a.md'), 'shop.zip', 'mac')).toEqual([])
      expect(await words(blob(...SPEC), 'requirements.md', 'mac')).toEqual([])
      expect(await words(new Blob(['not a zip']), 'shop.zip', 'mac')).toEqual([])
    })
  })
})

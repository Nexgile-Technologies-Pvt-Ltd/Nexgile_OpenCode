/**
 * SPC-17 step 4: `safeAssetName` turns any file name into one that stays inside the folder it is written to, and
 * `assetPath` / `attachmentIdOfAssetPath` go from an attachment to its `assets/` path and back.
 */
import { describe, expect, test } from 'bun:test'
import { assetPath, attachmentIdOfAssetPath, SAFE_ASSET_NAME_MAX, safeAssetName } from '../attachment-names.ts'

const ID = '01936f3c-7a2b-7c4d-8e5f-60718293a4b5'

describe('safeAssetName', () => {
  const cases: Array<[string, string]> = [
    ['screenshot.png', 'screenshot.png'],
    ['../../.github/workflows/x.yml.png', 'github-workflows-x.yml.png'],
    ['/etc/passwd', 'etc-passwd'],
    ['C:\\Windows\\system32\\evil.png', 'C-Windows-system32-evil.png'],
    ['Screen Shot 2026-12-03 at 10.15.00.png', 'Screen-Shot-2026-12-03-at-10.15.00.png'],
    ['a  --  b.txt', 'a-b.txt'],
    ['...hidden', 'hidden'],
    ['-dash-.log', 'dash-.log'],
    ['trailing.', 'trailing'],
    ['Grüße.png', 'Gr-e.png'],
    ['東京.png', 'png'],
    ['....', 'file'],
    ['', 'file'],
    ['🙂', 'file'],
    ['a\tb\nc.md', 'a-b-c.md'],
    ['under_score.v2.json', 'under_score.v2.json'],
  ]
  for (const [name, safe] of cases) {
    test(JSON.stringify(name), () => {
      expect(safeAssetName(name)).toBe(safe)
    })
  }

  test('NFC: a decomposed and a composed letter give the same name', () => {
    expect(safeAssetName('Cafe\u0301.png')).toBe(safeAssetName('Caf\u00e9.png'))
  })

  test('at most 80 characters, keeping the extension', () => {
    const long = `${'a'.repeat(150)}.png`
    const safe = safeAssetName(long)
    expect(safe.length).toBe(SAFE_ASSET_NAME_MAX)
    expect(safe.endsWith('.png')).toBe(true)
    expect(safeAssetName(`${'b'.repeat(200)}`)).toBe('b'.repeat(80))
    // the cut never leaves a dot or a dash before the extension
    const cut = safeAssetName(`${'c'.repeat(75)}-.-${'d'.repeat(20)}.jpeg`)
    expect(cut.length).toBeLessThanOrEqual(SAFE_ASSET_NAME_MAX)
    expect(cut).toMatch(/^c+\.jpeg$/)
  })

  test('every result is a plain name of safe characters', () => {
    const names = ['../a', 'a/../../b', '\u0000x', '%2e%2e%2fetc', '..\\..\\x', ' ', 'a'.repeat(500), '.git/config', 'x?.png#y']
    for (const n of names) {
      const s = safeAssetName(n)
      expect([n, /^[A-Za-z0-9._-]{1,80}$/.test(s)]).toEqual([n, true])
      expect([n, s.startsWith('.') || s.startsWith('-') || s.includes('/') || s.includes('..') && s.split('..').some((p) => p === '')]).toEqual([n, false])
    }
  })
})

describe('asset paths', () => {
  test('assets/<id>-<safe name>', () => {
    expect(assetPath(ID, '../../.github/workflows/x.yml.png')).toBe(`assets/${ID}-github-workflows-x.yml.png`)
  })

  test('the id back from a path', () => {
    expect(attachmentIdOfAssetPath(assetPath(ID, 'diagram.png'))).toBe(ID)
    expect(attachmentIdOfAssetPath(`assets/${ID}-file`)).toBe(ID)
    expect(attachmentIdOfAssetPath('assets/diagram.png')).toBeNull()
    expect(attachmentIdOfAssetPath(`../assets/${ID}-x.png`)).toBeNull()
    expect(attachmentIdOfAssetPath(`assets/${ID}-a/b.png`)).toBeNull()
    expect(attachmentIdOfAssetPath(`https://example.com/assets/${ID}-x.png`)).toBeNull()
  })
})

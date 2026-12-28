import { expect, test } from 'bun:test'
import { whyNoName } from '../names.ts'

test('names of files in a box', () => {
  for (const name of ['a', 'prices.csv', 'charts/may 2026.png', 'Übersicht.xlsx', '.hidden', 'a/b/c/d/e/f/g/h', '...', 'x'.repeat(255), '日本.txt', '-rf']) expect([name, whyNoName(name)]).toEqual([name, null])
  const refused = ['', '/etc/passwd', '../up', 'a/../b', 'a/..', './a', 'a//b', 'a/', 'a\\b', 'C:\\a', 'a\nb', 'a\0b', 'a\u202egnp.exe', 'a\u2028b', '\ud800', 'x'.repeat(256), 'ä'.repeat(128), 'a/b/c/d/e/f/g/h/i', '..', '.']
  for (const name of refused) expect([name, whyNoName(name)]).toEqual([name, expect.any(String)])
})

/** `nexgile setup` (CLI-9): what is ticked, and the table for a person, without the engine. */
import { afterAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { groupItems, isTicked } from '@nexgile/app-ui/renderer/components/bring-setup/groups.ts'
import { lookAtSetup } from '@nexgile/shared/setup-import'
import type { SetupItem } from '@nexgile/shared/setup-import/types'
import { SETUPS, writeFiles } from '../../../packages/shared/src/setup-import/__tests__/homes.ts'
import { UsageError } from '../src/args'
import { chosenBy, table, toggle } from '../src/commands/setup'
import { lineWidth, plain, type Line } from '../src/screen/text'

const root = mkdtempSync(join(tmpdir(), 'nexgile-setup-table-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const [home, shop, config] = ['home', 'shop', 'config'].map((name) => join(root, name)) as [string, string, string]
for (const setup of Object.values(SETUPS)) { writeFiles(home, setup.home, shop); writeFiles(shop, setup.repository, shop) }
// Windows has no name with the sign that begins a color
const TURNED = process.platform === 'win32' ? 'turn\u202e[31m' : 'turn\u202e\x1b[31m'
writeFiles(home, { [`.claude/commands/${TURNED}.md`]: 'x', [`.claude/commands/${'ü'.repeat(100)}.md`]: 'long' })
const { items } = lookAtSetup({ projectRoot: shop, homeDir: home, configDir: config, workspaceRoot: join(config, 'one'), platform: 'linux' }).look
const text = (lines: Line[]): string => lines.map(plain).join('\n')

describe('what is ticked', () => {
  it('is what the page ticks when nothing is named', () => {
    const { shown, ticks } = chosenBy(items, [])
    expect(shown).toEqual(items)
    expect(shown.filter((item) => isTicked(item, ticks))).toEqual(items.filter((item) => item.isTicked))
  })

  it('is a kind, by one or many: hooks too, but nothing that would have more rights or that exists here', () => {
    for (const name of ['hooks', 'hook', 'HOOKS']) {
      const { shown, ticks } = chosenBy(items, [name])
      expect(new Set(shown.map((item) => item.kind))).toEqual(new Set(['hook']))
      expect(shown.filter((item) => isTicked(item, ticks)).length).toBe(items.filter((item) => item.kind === 'hook' && item.state === 'new').length)
    }
    const { shown, ticks } = chosenBy(items, ['agents'])
    expect(shown.some((item) => item.rights === 'more')).toBe(true)
    expect(shown.filter((item) => isTicked(item, ticks)).some((item) => item.rights === 'more')).toBe(false)
  })

  it('is one entry by its id, whatever the page would tick', () => {
    const more = items.find((item) => item.rights === 'more' && item.kind === 'agent')!
    const { shown, ticks } = chosenBy(items, [more.id])
    expect(shown).toEqual([more])
    expect(isTicked(more, ticks)).toBe(true)
  })

  it('refuses a word that names nothing, and says what there is', () => {
    expect(() => chosenBy(items, ['comands'])).toThrow(UsageError)
    expect(() => chosenBy(items, ['comands'])).toThrow('commands')
    // A kind that this computer has nothing of is no mistake
    expect(chosenBy([], ['commands']).shown).toEqual([])
  })

  it('goes off and on again as it was offered', () => {
    const group = groupItems(items).groups.find((one) => one.kind === 'agent' && one.scope === 'person')!
    const ticks = new Map<string, boolean>()
    const on = (): SetupItem[] => group.items.filter((item) => isTicked(item, ticks))
    const offered = on()
    expect(offered.length).toBeLessThan(group.items.length)
    toggle(group, ticks)
    expect(on()).toEqual([])
    toggle(group, ticks)
    expect(on()).toEqual(offered)
  })
})

describe('the table', () => {
  for (const cells of [40, 60, 100]) {
    it(`fits into ${cells} columns, short and with every entry`, () => {
      for (const isAll of [false, true]) for (const line of table(items, new Map(), cells, isAll)) expect(lineWidth(line), plain(line)).toBeLessThanOrEqual(cells)
    })
  }

  it('has every entry with its file and its id when all are asked for, and nothing that steers the terminal', () => {
    const all = text(table(items, new Map(), 400, true))
    for (const item of items) expect(all.replace(/\s+/g, '')).toContain(item.id.replace(/\x1b\[31m|\u202e|\s+/g, ''))
    // eslint-disable-next-line no-control-regex
    expect(text(table(items, new Map(), 60, true))).not.toMatch(/[\x1b\u202e]/)
  })

  it('says ticks in signs and not in colours alone', () => {
    const lines = table(items, new Map(), 100).map(plain)
    expect(lines.some((line) => line.includes('[x] '))).toBe(true)
    expect(lines.some((line) => /\[ \] \d+ hooks?: /.test(line))).toBe(true)
    expect(lines.some((line) => line.includes('[-] '))).toBe(true)
  })

  it('says what to do where nothing is', () => {
    expect(text(table([], new Map(), 60))).toContain('Nothing found')
  })
})

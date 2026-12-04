/**
 * OPS-09 (#407) step 2: the help page `cloud-differences.md` is generated from RUN-10's cloud channel table and is
 * committed up to date. Every channel the cloud does not offer, or offers only later, belongs to exactly one group of
 * `USER_DIFFERENCES`, so a new desktop-only channel cannot reach the table without its words for people.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CLOUD_CHANNELS, type CloudChannelEntry } from '@nexgile/shared/protocol/cloud-availability'
import { target } from '../cloud-availability/render-docs.ts'
import { USER_DIFFERENCES, USER_DOC_PATH, areaIndex, groupChannels, missingChannels, renderCloudDifferences } from '../cloud-availability/user-differences.ts'

const namespaces = RPC_CHANNELS as unknown as Record<string, Record<string, string>>
const committed = readFileSync(USER_DOC_PATH, 'utf8')
const rendered = renderCloudDifferences(CLOUD_CHANNELS, namespaces)
const rows = (text: string) => text.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| In the desktop app |'))

describe('cloud-differences.md', () => {
  it('is up to date with the table (run bun run scripts/cloud-availability/render-docs.ts --user)', () => {
    expect(committed === rendered, 'cloud-differences.md is out of date: run bun run scripts/cloud-availability/render-docs.ts --user').toBe(true)
  })

  it('puts every channel the cloud does not offer, or offers later, in exactly one group', () => {
    const { byGroup, problems } = groupChannels(CLOUD_CHANNELS, areaIndex(namespaces))
    expect(problems).toEqual([])
    const grouped = [...byGroup.values()].flat()
    expect(grouped.toSorted()).toEqual(missingChannels(CLOUD_CHANNELS).toSorted())
    expect(new Set(grouped).size).toBe(grouped.length)
  })

  it('has a row for every group that still has a channel, and no group that matches nothing', () => {
    const { byGroup } = groupChannels(CLOUD_CHANNELS, areaIndex(namespaces))
    const missing = missingChannels(CLOUD_CHANNELS)
    const area = areaIndex(namespaces)
    for (const group of USER_DIFFERENCES) {
      for (const m of group.match) expect([group.what, m, missing.some((c) => c === m || area(c) === m)]).toEqual([group.what, m, true])
      expect([group.what, byGroup.has(group)]).toEqual([group.what, true])
      if (!group.hidden) expect(rows(rendered)).toContain(`| ${group.what} | ${group.instead} |`)
    }
    expect(rows(rendered).length).toBe(USER_DIFFERENCES.filter((g) => !g.hidden).length)
  })

  it('names no channel, and links only to other help pages', () => {
    for (const channel of Object.keys(CLOUD_CHANNELS)) expect([channel, rendered.includes(`\`${channel}\``)]).toEqual([channel, false])
    const links = [...rendered.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]!)
    expect(links.length).toBeGreaterThan(0)
    for (const link of links) expect(link).toMatch(/^\.\/[a-z0-9-]+\.md(#[a-z0-9-]+)?$/)
  })

  it('drops a row when its feature comes to the cloud', () => {
    const table: Record<string, CloudChannelEntry> = { ...CLOUD_CHANNELS }
    for (const channel of ['gitbash:check', 'gitbash:browse', 'gitbash:setPath']) {
      expect(table[channel]?.host).toBe('none')
      table[channel] = { ...table[channel]!, host: 'runner', status: 'available' }
    }
    const page = renderCloudDifferences(table, namespaces)
    expect(rendered).toContain('| Git Bash on Windows |')
    expect(page).not.toContain('| Git Bash on Windows |')
    expect(rows(page).length).toBe(rows(rendered).length - 1)
  })

  it('stops on a channel no group covers, or one that two groups cover', () => {
    const table: Record<string, CloudChannelEntry> = { ...CLOUD_CHANNELS, 'newArea:ping': { ...CLOUD_CHANNELS['gitbash:check']! } }
    const withArea = { ...namespaces, newArea: { PING: 'newArea:ping' } }
    expect(() => renderCloudDifferences(table, withArea)).toThrow('newArea:ping (area newArea) is not offered in the cloud, and no group of USER_DIFFERENCES covers it')
    expect(() => renderCloudDifferences(table, namespaces)).toThrow('newArea:ping (area unknown)')
    const twice = [...USER_DIFFERENCES, { what: 'Again', instead: 'Again', match: ['gitbash'] }]
    expect(() => renderCloudDifferences(CLOUD_CHANNELS, namespaces, twice)).toThrow('gitbash:check is covered by 2 groups of USER_DIFFERENCES')
  })

  it('lets a channel name win over its area', () => {
    const groups = [
      { what: 'Area', instead: 'a', match: ['gitbash'] },
      { what: 'Name', instead: 'b', match: ['gitbash:check'] },
    ]
    const table = Object.fromEntries(['gitbash:check', 'gitbash:browse'].map((c) => [c, CLOUD_CHANNELS[c]!]))
    const { byGroup, problems } = groupChannels(table, areaIndex(namespaces), groups)
    expect(problems).toEqual([])
    expect(byGroup.get(groups[0]!)).toEqual(['gitbash:browse'])
    expect(byGroup.get(groups[1]!)).toEqual(['gitbash:check'])
  })

  it('is written by render-docs.ts --user, to the bundled page or the file given', () => {
    expect(target(['--user'])).toEqual({ path: USER_DOC_PATH, text: rendered, command: 'bun run scripts/cloud-availability/render-docs.ts --user' })
    expect(target(['--user', '--check']).path).toBe(USER_DOC_PATH)
    expect(target(['--user', '/tmp/page.md', '--check'])).toMatchObject({ path: '/tmp/page.md', text: rendered })
    expect(target(['--check']).path.replaceAll('\\', '/').endsWith('docs/cloud-features.md')).toBe(true)
  })
})

/**
 * RUN-10 (#387) step 10: `docs/cloud-features.md` is generated from the cloud channel table and is
 * committed up to date. It lists every channel under its area, every planned channel with its issue
 * (also grouped by issue), and the reason of every channel that is not offered.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CLOUD_CHANNELS, type CloudChannelEntry } from '@nexgile/shared/protocol/cloud-availability'
import { DOC_PATH, renderCloudFeatures } from '../cloud-availability/render-docs.ts'

const committed = readFileSync(DOC_PATH, 'utf8')
const rendered = renderCloudFeatures()

/** The lines of one area's section. */
function section(text: string, namespace: string): string {
  const start = text.indexOf(`\n### ${namespace}\n`)
  if (start < 0) return ''
  const end = text.indexOf('\n### ', start + 1)
  return text.slice(start, end < 0 ? undefined : end)
}

describe('docs/cloud-features.md', () => {
  it('is up to date with the table (run bun run scripts/cloud-availability/render-docs.ts)', () => {
    expect(committed === rendered, 'docs/cloud-features.md is out of date: run bun run scripts/cloud-availability/render-docs.ts').toBe(true)
  })

  it('names every channel once, under its own area, with its planned issue or its reason', () => {
    const groups = RPC_CHANNELS as unknown as Record<string, Record<string, string>>
    for (const [namespace, group] of Object.entries(groups)) {
      const text = section(rendered, namespace)
      expect(text, `no section for ${namespace}`).not.toBe('')
      for (const channel of new Set(Object.values(group))) {
        const entry = CLOUD_CHANNELS[channel]!
        const row = text.split('\n').find(l => l.startsWith(`| \`${channel}\` |`))
        expect(row, `${channel} in ${namespace}`).toBeDefined()
        if (entry.status === 'planned') expect(row, channel).toContain(`| ${entry.issue} |`)
        if (entry.host === 'none') expect(row, channel).toContain(entry.note.replace(/\|/g, '\\|'))
      }
    }
    const rows = rendered.split('\n').filter(l => /^\| `[^`]+` \|/.test(l)).map(l => l.slice(3, l.indexOf('`', 3)))
    expect(new Set(rows).size).toBe(rows.length)
    expect(rows.length).toBe(Object.keys(CLOUD_CHANNELS).length)
  })

  it('lists the planned channels by issue and the counts per host and status', () => {
    const planned = Object.entries(CLOUD_CHANNELS).filter(([, e]) => e.status === 'planned')
    for (const [channel, e] of planned) {
      const line = rendered.split('\n').find(l => l.startsWith(`| ${e.issue} | `))
      expect(line, e.issue).toContain(`\`${channel}\``)
    }
    const runnerAvailable = Object.values(CLOUD_CHANNELS).filter(e => e.host === 'runner' && e.status === 'available').length
    expect(rendered).toContain(`| Served by runner | ${runnerAvailable} |`)
    expect(rendered).toContain(`${Object.keys(CLOUD_CHANNELS).length} channels.`)
  })

  it('changes when the table changes, and names a channel that has no entry', () => {
    const table: Record<string, CloudChannelEntry> = { ...CLOUD_CHANNELS, 'system:versions': { ...CLOUD_CHANNELS['system:versions']!, status: 'planned', issue: 'RUN-15' } }
    expect(renderCloudFeatures(table)).not.toBe(rendered)
    expect(renderCloudFeatures(table)).toContain('| RUN-15 | `system:versions` |')
    const groups = { ...(RPC_CHANNELS as unknown as Record<string, Record<string, string>>), newArea: { PING: 'newArea:ping' } }
    expect(section(renderCloudFeatures(CLOUD_CHANNELS, groups), 'newArea')).toContain('No entry in the table yet:\n\n- `newArea:ping`')
  })

  it('escapes a | in a note so the table keeps its columns', () => {
    const table: Record<string, CloudChannelEntry> = { ...CLOUD_CHANNELS, 'system:versions': { ...CLOUD_CHANNELS['system:versions']!, note: 'a | b' } }
    const row = renderCloudFeatures(table).split('\n').find(l => l.startsWith('| `system:versions` |'))!
    expect(row.endsWith('| a \\| b |')).toBe(true)
  })
})

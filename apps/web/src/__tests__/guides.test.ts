/**
 * The guides of Specs (`packages/agent-resources/resources/docs/specs-*.md`) are what people read under Help, and what the
 * project's agent answers from when somebody asks "Where do I …?". So they name what the app has today: a button, a tab or a
 * page that got another name, moved or went away turns this red. On 29 December 2026 six guides still described the screens
 * from before plan #1848, and the agent sent people to tabs that were gone.
 *
 * - **Bold** is a text of the app, exactly as in `en.json`, or the beginning of a line, which ends with a colon. `**A** > **B**` is a way.
 * - A tab, a tool and a page of the settings are looked up in the lists that the app itself is made from.
 * - `specs-places.md` has every place of the menu, every tool and every tab of the settings, with its group, its address and who has it.
 *
 * Red because a name changed: write the new name into the guide. Red because a place is new: add its line to `specs-places.md`.
 */
import { describe, expect, it } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AGENT_CHAT_FEWER_PLACES, agentChatAppGuidesLine } from '@nexgile/shared/specs/agent-chat-prompt'
import en from '../../../../packages/shared/src/i18n/locales/en.json'
import { orgSettingsRegistry } from '../settings/registry'
import '../settings/pages'
import { MENU_GROUPS, placesFor, PLACES, REQUIREMENT_PLACES, TOOL_GROUPS, type PlaceAccess, type PlaceId } from '../specs/components/project-places'
import { SIDE_TABS } from '../specs/editor/side-panel-places'
import { SETTINGS_TAB_GROUPS, SETTINGS_TAB_KEYS } from '../specs/pages/settings-groups'
import { projectPath, projectSettingsPath, workItemsPath, type SettingsTab } from '../specs/paths'
import { visibleSettingsTabs } from '../specs/permissions'

const GUIDES = join(import.meta.dir, '../../../../packages/agent-resources/resources/docs')
const texts = en as Record<string, string>
const word = (key: string): string => texts[key] ?? `no text ${key}`

/** What a guide says of another app: the desktop app has settings of its own. */
const OF_ANOTHER_APP: Readonly<Record<string, readonly string[]>> = { 'specs-mcp.md': ['Settings > Account'] }

const guides = readdirSync(GUIDES).filter(name => /^specs-.*\.md$/.test(name)).toSorted().map((name) => {
  const text = readFileSync(join(GUIDES, name), 'utf-8')
  // blocks and pieces of code are what a person types, not what the app shows; `**A > B**` and `**A** > **B**` are the same way
  const read = text.replace(/^```[\s\S]*?^```$/gm, '').replace(/`[^`\n]*`/g, ' ').replace(/\s+/g, ' ').replace(/\*\*([^*]+)\*\*/g, (_, bold: string) => bold.split(' > ').map(part => `**${part}**`).join(' > '))
  return { name, text, read }
})
/** The names of the screens from before plan #1848. Only the last section of `specs-places.md` says what became of them. */
const OF_BEFORE = /workflow bar|(?:approvals|suggestions|checks|work items|specs|my work|activity) tab\b|tab (?:bar )?(?:approvals|suggestions|checks|work items|specs|my work)\b/i
const guide = (name: string) => guides.find(entry => entry.name === name)!

const exact = new Set(Object.values(texts))
/** Texts with a value in them, such as "Build the next one: {{name}}". One that is hardly more than its values would fit everything. */
const withValues = Object.values(texts).filter(text => text.includes('{{') && text.replace(/\{\{[^}]*\}\}|[^\p{L}]/gu, '').length >= 8).map(text =>
  new RegExp(`^${text.split(/\{\{[^}]*\}\}/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+')}$`))
const isText = (name: string): boolean => exact.has(name) || exact.has(`${name}…`) || withValues.some(pattern => pattern.test(name))

const placeName = (id: PlaceId) => word(PLACES.find(place => place.id === id)!.name)
const projectTabs = new Set(Object.values(SETTINGS_TAB_KEYS).map(word))
const orgTabs = new Set(orgSettingsRegistry.all().map(page => word(page.titleKey)))
const tools = new Set(TOOL_GROUPS.flatMap(group => group.places.map(placeName)))
/** Everything in the app of a project that a guide may call a tab. */
const tabs = new Set([
  ...SIDE_TABS.map(tab => word(`specs.frame.${tab}`)), ...REQUIREMENT_PLACES.map(id => (id === 'specs' ? 'Specs' : placeName(id))), ...projectTabs, ...orgTabs,
  ...Object.entries(texts).filter(([key]) => /^(specs\.tests\.nav|web\.account\.tabs)\.\w+$/.test(key)).map(([, text]) => text),
])

describe('the guides of Specs name what the app has', () => {
  it('there are guides to look at', () => {
    expect(guides.length).toBeGreaterThanOrEqual(9)
    expect(tabs.size).toBeGreaterThan(40)
    expect(orgTabs.size).toBeGreaterThan(15)
  })

  for (const { name, read } of guides) {
    it(`${name}: every bold text is a text of the app, or begins a line and ends with a colon`, () => {
      const unknown = [...read.matchAll(/\*\*([^*]+)\*\*/g)].map(match => match[1]!).filter(bold => !bold.endsWith(':') && !isText(bold))
      expect([...new Set(unknown)]).toEqual([])
    })

    it(`${name}: a tab, a tool and a page of the settings are where the guide says`, () => {
      const wrong: string[] = []
      for (const [, before, after] of read.matchAll(/\btab \*\*([^*]+)\*\*|\*\*([^*]+)\*\* tab\b/gi)) if (!tabs.has((before ?? after)!)) wrong.push(`the tab ${before ?? after}`)
      for (const [, tool] of read.matchAll(/\*\*All tools\*\* > \*\*([^*]+)\*\*/g)) if (!tools.has(tool!)) wrong.push(`All tools > ${tool}`)
      for (const match of read.matchAll(/\*\*Settings\*\* > \*\*([^*]+)\*\*/g)) {
        const tab = match[1]!
        if (OF_ANOTHER_APP[name]?.includes(`Settings > ${tab}`) || projectTabs.has(tab)) continue
        // a project has no such tab, so the sentence has to say whose settings are meant
        if (!orgTabs.has(tab) || !/organisation/.test(read.slice(Math.max(0, match.index - 160), match.index))) wrong.push(`Settings > ${tab}`)
      }
      expect(wrong).toEqual([])
    })

    it(`${name}: no name from before the screens of plan #1848`, () => {
      const today = read.split('## Names of before')[0]!.replaceAll('**', '')
      expect(today.match(OF_BEFORE)?.[0] ?? null).toBeNull()
    })
  }
})

describe('the guides that the agent is sent to', () => {
  it('are there, and the page it takes as its example has that address', () => {
    const line = agentChatAppGuidesLine({ orgSlug: 'org', key: 'KEY' })
    const named = [...line.matchAll(/[\w-]+\.md/g)].map(match => match[0])
    expect(named.filter(name => !existsSync(join(GUIDES, name)))).toEqual([])
    // every guide of Specs, but the one for coding agents outside of the app
    expect(guides.map(entry => entry.name).filter(name => !named.includes(name))).toEqual(['specs-mcp.md'])
    expect(line).toContain(`[${placeName('items')}](${workItemsPath('org', 'KEY')})`)
  })
})

describe('who sees less than a member', () => {
  const less = { key: 'KEY', kind: 'project', allowed: ['project.view', 'document.read', 'document.edit', 'spec.create'], myRole: 'editor' }
  const namesOf = (project: object) => placesFor({ project: project as PlaceAccess['project'], isOn: () => true, agentOff: false }).map(place => placeName(place.id)).toSorted()

  it('has the places that the agent is told, and the guide the same', () => {
    expect<readonly string[]>(AGENT_CHAT_FEWER_PLACES.part.toSorted()).toEqual(namesOf({ ...less, areas: [] }))
    expect<readonly string[]>(AGENT_CHAT_FEWER_PLACES.guest.toSorted()).toEqual(namesOf({ ...less, guest: true }))
    const text = guide('specs-places.md').read
    const says = (from: string, to: string) => [...text.slice(text.indexOf(from) + from.length, text.indexOf(to)).matchAll(/\*\*([^*]+)\*\*/g)].map(match => match[1]!)
    const part = says('**Who works on a part of the project:**', '**A guest with a role in the project:**')
    expect(part.toSorted()).toEqual(namesOf({ ...less, areas: [] }))
    expect([...part, ...says('**A guest with a role in the project:**', 'The code is for members')].toSorted()).toEqual(namesOf({ ...less, guest: true }))
  })
})

describe('the guide that says where everything is', () => {
  /** The rows of its tables: the group, the name, what it is, the address. A row without a group belongs to the one above it. */
  const rows: { group: string; name: string; says: string; address: string }[] = []
  for (const line of guide('specs-places.md').text.split('\n')) {
    const cells = line.split('|').slice(1, -1).map(cell => cell.trim())
    if (cells.length !== 4 || /^(-+|Group)$/.test(cells[0]!)) continue
    const plain = (cell: string) => cell.replaceAll('**', '').replaceAll('`', '')
    rows.push({ group: plain(cells[0]!) || rows.at(-1)?.group || '', name: plain(cells[1]!), says: cells[2]!, address: plain(cells[3]!) })
  }
  const project = { key: 'KEY', kind: 'project', allowed: [], myRole: 'owner' } as unknown as Parameters<(typeof PLACES)[number]['path']>[1]
  /** The end of an address of the project; of a page above the projects the whole of it. */
  const behind = (path: string) => (path.startsWith(projectPath('org', 'KEY')) ? path.slice(projectPath('org', 'KEY').length) : path.replace('/o/org/', '/o/<organisation>/').replace('KEY', '<KEY>'))

  it('has every place of the menu and every tool, in its group, with its address', () => {
    const wanted = [
      { group: '', name: placeName('home'), address: '' },
      ...[...MENU_GROUPS, ...TOOL_GROUPS].flatMap(group => group.places.map(id => ({ group: word(group.name), name: placeName(id), address: behind(PLACES.find(place => place.id === id)!.path('org', project)) }))),
    ]
    expect(rows.filter(row => !row.address.startsWith('/settings/')).map(({ group, name, address }) => ({ group, name, address }))).toEqual(wanted)
  })

  it('has every tab of the settings, in its group, with its address', () => {
    const wanted = SETTINGS_TAB_GROUPS.flatMap(group => group.tabs.map(tab => ({ group: word(group.titleKey), name: word(SETTINGS_TAB_KEYS[tab]), address: behind(projectSettingsPath('org', 'KEY', tab)) })))
    expect(rows.filter(row => row.address.startsWith('/settings/')).map(({ group, name, address }) => ({ group, name, address }))).toEqual(wanted)
  })

  it('says of a tab that not everybody has it, and only of such a tab', () => {
    const everybody = visibleSettingsTabs({ allowed: ['project.view', 'document.read'], myRole: 'viewer' })
    const says = (tab: SettingsTab) => rows.find(row => row.address === behind(projectSettingsPath('org', 'KEY', tab)))!.says
    const wrong = SETTINGS_TAB_GROUPS.flatMap(group => group.tabs).filter(tab => /\b(Owners and Admins|Editors and above)$/.test(says(tab)) === everybody.includes(tab))
    expect(wrong).toEqual([])
  })
})

/**
 * The search of the settings window: finds a page by its name and description, and by the settings on it, so
 * that "timeout" shows AI Provider with "Command timeout" under it.
 *
 * What stands on a page is read from its texts, not from a second list: a setting is a text with its explanation
 * beside it (`settings.ai.commandTimeout` and `settings.ai.commandTimeoutDesc`), a section is a `title`. Other
 * texts (buttons, errors, states) find nothing.
 */
import { matchesSearchQuery, searchItems } from '@nexgile/shared/search'
import type { HostMethodName } from '@/host/types'
import { getSettingsChildPages, type SettingsSubpage } from '../../../shared/settings-registry'

/** Texts of a page beyond `settings.<page>.`; `needs` is the method without which the host leaves the section out. */
type PageTexts = { prefix: string; needs?: HostMethodName }

const PAGE_TEXTS: Partial<Record<SettingsSubpage, readonly PageTexts[]>> = {
  app: [
    { prefix: 'settings.notifications.' },
    { prefix: 'settings.power.', needs: 'setKeepAwakeWhileRunning' },
    { prefix: 'settings.background.', needs: 'setBackgroundSettings' },
    { prefix: 'settings.codeGraph.', needs: 'getCodeGraphSettings' },
    { prefix: 'settings.computerUse.', needs: 'getComputerUseSettings' },
    { prefix: 'settings.workspaceScreen.', needs: 'screen.state' },
    { prefix: 'settings.network.', needs: 'setNetworkProxySettings' },
    { prefix: 'settings.sandbox.', needs: 'getSandboxSettings' },
  ],
  browser: [{ prefix: 'settings.browserSites.' }],
  permissions: [{ prefix: 'settings.agentIgnore.' }, { prefix: 'settings.mcpEnvVars.' }],
  'slash-commands': [{ prefix: 'settings.slashCommands.' }],
}

type Page = { id: SettingsSubpage; labelKey: string; descriptionKey: string }
type Setting = { name: string; description: string }

/** The settings and sections a page shows, from the texts `texts` (key → text of the language in use). */
export function settingsOfPage(id: SettingsSubpage, texts: Readonly<Record<string, unknown>>, offered: (name: HostMethodName) => boolean): Setting[] {
  const prefixes = [`settings.${id}.`, ...(PAGE_TEXTS[id] ?? []).filter(p => !p.needs || offered(p.needs)).map(p => p.prefix)]
  const text = (key: string) => (typeof texts[key] === 'string' ? texts[key] : undefined)
  const found: Setting[] = []
  for (const key of Object.keys(texts)) {
    const prefix = prefixes.find(p => key.startsWith(p))
    // The page's own title and description are its row in the list
    if (!prefix || (key === `settings.${id}.title`)) continue
    const name = text(key)
    const description = text(`${key}Desc`) ?? text(`${key}Description`) ?? (key === `${prefix}title` ? text(`${prefix}description`) ?? '' : undefined)
    // A text with a value in it is a sentence about something, not the name of a setting
    if (name && description !== undefined && !name.includes('{{')) found.push({ name, description })
  }
  return found
}

export type FoundSettingsPage<P extends Page> = { page: P; setting?: string }

/**
 * The pages for what was typed: first those whose own name or description has it (a page shown inside another's
 * section, as MCP Marketplace, is found through its parent's row), then those with such a setting, which is named.
 */
export function searchSettingsPages<P extends Page>(
  pages: readonly P[],
  query: string,
  t: (key: string) => string,
  texts: Readonly<Record<string, unknown>>,
  offered: (name: HostMethodName) => boolean,
): FoundSettingsPage<P>[] {
  if (!query.trim()) return pages.map(page => ({ page }))
  const byName = searchItems(pages, query, page => [
    t(page.labelKey),
    t(page.descriptionKey),
    ...getSettingsChildPages(page.id).flatMap(child => [t(child.labelKey), t(child.descriptionKey)]),
  ])
  // The settings' texts only: the whole language is not gone through again for each page
  const settingsTexts = Object.fromEntries(Object.entries(texts).filter(([key]) => key.startsWith('settings.')))
  const bySetting = pages.filter(page => !byName.includes(page)).flatMap(page => {
    const settings = settingsOfPage(page.id, settingsTexts, offered)
    // A setting of that name goes before one that only mentions it
    const setting = settings.find(s => matchesSearchQuery(query, s.name)) ?? settings.find(s => matchesSearchQuery(query, s.name, s.description))
    return setting ? [{ page, setting: setting.name, named: matchesSearchQuery(query, setting.name) }] : []
  })
  return [
    ...byName.map(page => ({ page })),
    ...[...bySetting.filter(f => f.named), ...bySetting.filter(f => !f.named)].map(({ page, setting }) => ({ page, setting })),
  ]
}

/** What the page "Plugins" says (CTL-14, docs/cloud/plugin-rules.md), without drawing it: what a plugin may do in words, and why something was refused. */
import type { TFunction } from 'i18next'
import { ORG_PLUGIN_LIMITS as L, type OrgPlugin, type OrgPluginFrom, type OrgPluginProblem, type OrgPluginStanding, type PluginBrings, type PluginChanges, type PluginsAllowed, type PluginTrouble } from '@nexgile/platform-client'
import { formatList, formatNumber, startSentence } from '../../../format'
import { codeOf, detailString, reasonOf, statusOf } from '../../../shell/errors'
import { settingsProblem, type SettingsProblem } from '../../settings-errors'

// ── what holds ───────────────────────────────────────────────────────────────

export const ALLOWED_KEYS: Readonly<Record<PluginsAllowed, { name: string; hint: string }>> = {
  all: { name: 'web.settings.plugins.which.all', hint: 'web.settings.plugins.which.allHint' },
  list: { name: 'web.settings.plugins.which.list', hint: 'web.settings.plugins.which.listHint' },
  none: { name: 'web.settings.plugins.which.none', hint: 'web.settings.plugins.which.noneHint' },
}
/** `null`: it was read, and nobody has said yet what holds for it. */
export type Standing = OrgPluginStanding | null
export const STANDING_KEYS: Readonly<Record<OrgPluginStanding, { name: string; hint: string }>> = {
  everybody: { name: 'web.settings.plugins.standing.everybody', hint: 'web.settings.plugins.standing.everybodyHint' },
  recommended: { name: 'web.settings.plugins.standing.recommended', hint: 'web.settings.plugins.standing.recommendedHint' },
  allowed: { name: 'web.settings.plugins.standing.allowed', hint: 'web.settings.plugins.standing.allowedHint' },
  forbidden: { name: 'web.settings.plugins.standing.forbidden', hint: 'web.settings.plugins.standing.forbiddenHint' },
}
export const STANDING_TONES: Readonly<Record<OrgPluginStanding | 'waits', string>> = {
  everybody: 'bg-accent-tint text-accent',
  recommended: 'bg-kind-unclear-tint text-kind-unclear',
  allowed: 'bg-fill-selected text-foreground',
  forbidden: 'bg-destructive-tint text-destructive',
  waits: 'bg-info-tint text-info',
}

/** "1.2.0", or "version 3" of one whose files name none. */
export const versionWords = ({ version, number }: { version: string | null; number: number }, t: TFunction): string => version ?? t('web.settings.plugins.versionNumber', { number: formatNumber(number) })

export const placeWords = (from: OrgPluginFrom, t: TFunction): string => {
  switch (from.kind) {
    case 'file':
      return t('web.settings.plugins.from.file', { name: from.name })
    case 'repository':
      return t('web.settings.plugins.from.repository', { place: shortPlace(from.address, from.ref, from.path) })
    case 'marketplace':
      return t('web.settings.plugins.from.marketplace', { name: from.name })
    case 'nowhere':
      return from.address ? t('web.settings.plugins.from.onlyAddress', { place: shortPlace(from.address, null, '') }) : t('web.settings.plugins.from.onlyName')
  }
}
/** `acme/plugins` of GitHub, as everywhere else, and everything else with its host. */
export function shortPlace(address: string, ref: string | null = null, path = ''): string {
  const short = address.replace(/^https:\/\/(?:github\.com\/)?/, '').replace(/\.git$/, '')
  return `${short}${ref ? `@${ref}` : ''}${path ? `, ${path}` : ''}`
}

// ── what a plugin may do ─────────────────────────────────────────────────────

const list = (words: string[], locale: string): string => formatList(words, { locale, type: 'conjunction', style: 'narrow' })
/** So many addresses and programs are named in one line; the rest is counted. */
const NAMED = 2

/** "1 hook, address api.tickets.test, 2 commands": what can do the most stands first. */
export function bringsParts(brings: PluginBrings, t: TFunction): string[] {
  const parts: string[] = []
  const count = (key: string, n: number) => { if (n > 0) parts.push(t(key, { count: n, number: formatNumber(n) })) }
  const named = (key: string, names: readonly string[]) => {
    if (names.length === 0) return
    const more = names.length - NAMED
    parts.push(t(key, { count: names.length, names: names.slice(0, NAMED).join(', ') }) + (more > 0 ? ` ${t('web.settings.plugins.brings.andMore', { count: more, number: formatNumber(more) })}` : ''))
  }
  count('web.settings.plugins.brings.hooks', brings.hooks.length)
  named('web.settings.plugins.brings.programs', brings.programs)
  named('web.settings.plugins.brings.addresses', brings.addresses)
  count('web.settings.plugins.brings.sources', brings.sources.length)
  if (brings.instructs) parts.push(t('web.settings.plugins.brings.instructs'))
  count('web.settings.plugins.brings.commands', brings.commands.length)
  count('web.settings.plugins.brings.agents', brings.agents.length)
  count('web.settings.plugins.brings.skills', brings.skills.length)
  count('web.settings.plugins.brings.binaries', brings.binaries.length)
  count('web.settings.plugins.brings.scripts', brings.scripts.length)
  return parts
}

/** In one line what a version does that the one before did not. */
export function changesWords(changes: PluginChanges, t: TFunction, locale: string): string {
  const [added, gone] = [bringsParts(changes.added, t), bringsParts(changes.gone, t)]
  const said = [
    ...(added.length > 0 ? [t('web.settings.plugins.changes.new', { what: list(added, locale) })] : []),
    ...(gone.length > 0 ? [t('web.settings.plugins.changes.gone', { what: list(gone, locale) })] : []),
  ]
  if (said.length > 0) return said.join(' · ')
  const files = changes.files.added + changes.files.gone + changes.files.changed
  return t('web.settings.plugins.changes.onlyFiles', { count: files, number: formatNumber(files) })
}
/** In one line what a plugin does of which nothing is used yet. */
export function wholeWords(changes: PluginChanges, t: TFunction, locale: string): string {
  const parts = bringsParts(changes.added, t)
  return parts.length > 0 ? startSentence(list(parts, locale)) : t('web.settings.plugins.brings.nothing')
}

export interface BringsGroup {
  key: string
  title: string
  rows: Array<{ text: string; about?: string }>
}
/** Everything, one group below the other. Only what is there. */
export function bringsGroups(brings: PluginBrings, t: TFunction): BringsGroup[] {
  const plain = (rows: readonly string[]) => rows.map((text) => ({ text }))
  return [
    {
      key: 'hooks', title: t('web.settings.plugins.group.hooks'),
      rows: brings.hooks.map(({ event, when, runs }) => ({ text: runs, about: when ? t('web.settings.plugins.group.hookFor', { event, when }) : t('web.settings.plugins.group.hookAt', { event }) })),
    },
    { key: 'sources', title: t('web.settings.plugins.group.sources'), rows: brings.sources.map(({ name, kind, reaches }) => ({ text: reaches, about: `${name} · ${t(SOURCE_KEYS[kind])}` })) },
    { key: 'addresses', title: t('web.settings.plugins.group.addresses'), rows: plain(brings.addresses) },
    { key: 'programs', title: t('web.settings.plugins.group.programs'), rows: plain(brings.programs) },
    { key: 'commands', title: t('web.settings.plugins.group.commands'), rows: plain(brings.commands.map((one) => `/${one.replace(/^\//, '')}`)) },
    { key: 'agents', title: t('web.settings.plugins.group.agents'), rows: plain(brings.agents) },
    { key: 'skills', title: t('web.settings.plugins.group.skills'), rows: plain(brings.skills) },
    { key: 'scripts', title: t('web.settings.plugins.group.scripts'), rows: plain(brings.scripts) },
    { key: 'binaries', title: t('web.settings.plugins.group.binaries'), rows: plain(brings.binaries) },
  ].filter(({ rows }) => rows.length > 0)
}
const SOURCE_KEYS: Readonly<Record<PluginBrings['sources'][number]['kind'], string>> = {
  program: 'web.settings.plugins.source.program', address: 'web.settings.plugins.source.address', folder: 'web.settings.plugins.source.folder',
}
export const TROUBLE_KEYS: Readonly<Record<PluginTrouble, string>> = {
  not_here: 'web.settings.plugins.trouble.notHere', changed: 'web.settings.plugins.trouble.changed', program_missing: 'web.settings.plugins.trouble.programMissing',
}
export const PLACE_PROBLEM_KEYS: Readonly<Record<OrgPluginProblem['code'], string>> = {
  not_read: 'web.settings.plugins.place.notRead', gone: 'web.settings.plugins.place.gone', refused: 'web.settings.plugins.place.refused',
}

/** What of a plugin somebody has to look at: it waits, something newer waits, its place cannot be read, or workspaces have trouble with it. */
export const needsSomebody = ({ standing, news, problem, troubles }: OrgPlugin): boolean => standing !== 'forbidden' && (news !== null || problem !== null || troubles > 0)

// ── why something was refused ────────────────────────────────────────────────

/** Somebody else was faster: the page reads what they saved. */
export const isChangedMeanwhile = (error: unknown): boolean => reasonOf(error) === 'version_conflict'

const REASONS: Readonly<Record<string, string>> = {
  version_conflict: 'web.settings.plugins.problem.changedMeanwhile', name_taken: 'web.settings.plugins.problem.nameTaken', already_there: 'web.settings.plugins.problem.alreadyThere',
  marketplace_forbidden: 'web.settings.plugins.problem.marketplaceForbidden', version_needed: 'web.settings.plugins.problem.onlyItsName', no_version: 'web.settings.plugins.problem.noVersion',
  no_source: 'web.settings.plugins.problem.noSource', no_marketplace: 'web.settings.plugins.problem.noMarketplace',
  // the place that somebody named
  no_address: 'web.settings.plugins.problem.noAddress', password: 'web.settings.plugins.problem.password', no_repository: 'web.settings.plugins.problem.noRepository', other_page: 'web.settings.plugins.problem.otherPage',
  own_network: 'web.settings.plugins.problem.ownNetwork', not_open: 'web.settings.plugins.problem.notOpen', address_busy: 'web.settings.plugins.problem.addressBusy', address_away: 'web.settings.plugins.problem.addressAway',
  repository_too_large: 'web.settings.plugins.problem.repositoryTooLarge', no_git: 'web.settings.plugins.problem.noGit', no_branch: 'web.settings.plugins.problem.noBranch', no_ref: 'web.settings.plugins.problem.noRef',
  repository_removed: 'web.settings.plugins.problem.repositoryRemoved', provider_not_supported: 'web.settings.plugins.problem.otherHost', too_much_at_once: 'web.settings.plugins.problem.repositoryTooLarge',
}
/** What keeps files from being a plugin. `{{file}}` is the one that it is about. */
const RULES: Readonly<Record<string, string>> = {
  not_an_archive: 'web.settings.plugins.problem.noArchive', too_large: 'web.settings.plugins.problem.tooLarge', too_many_files: 'web.settings.plugins.problem.tooManyFiles', link: 'web.settings.plugins.problem.link',
  path: 'web.settings.plugins.problem.path', no_plugin: 'web.settings.plugins.problem.noPlugin', several: 'web.settings.plugins.problem.several', name: 'web.settings.plugins.problem.name', secret: 'web.settings.plugins.problem.secret',
}

export function pluginProblem(error: unknown): SettingsProblem {
  const code = codeOf(error)
  const limits = { size: formatNumber(L.bytes / 1024 / 1024), files: formatNumber(L.files) }
  if (code === 'bundle_invalid') {
    const file = detailString(error, 'file')
    const key = RULES[detailString(error, 'rule') ?? '']
    if (key) return { key, values: { ...limits, file: file ?? '' } }
  }
  const reason = reasonOf(error) ?? ''
  if (Object.hasOwn(REASONS, reason)) return { key: REASONS[reason]! }
  if (code === 'limit_reached') {
    return detailString(error, 'limit') === 'org_plugin_marketplaces'
      ? { key: 'web.settings.plugins.problem.tooManyMarketplaces', values: { max: formatNumber(L.marketplaces) } }
      : { key: 'web.settings.plugins.problem.tooManyPlugins', values: { max: formatNumber(L.plugins) } }
  }
  if (statusOf(error) === 413) return { key: 'web.settings.plugins.problem.tooLarge', values: { ...limits, file: '' } }
  return settingsProblem(error)
}

/** The words of the ready skills (BLD-6, docs/agents/skills.md#ready-skills), without React: what is in one, what it needs, how its cases ended, and what a search finds. */
import type { TFunction } from 'i18next'
import { findProjects, type Found } from '@nexgile/agent-spec/app-store'
import { SKILL_TEXT } from '@nexgile/agent-spec/skills'
import type { StudioBranch, StudioReadyArea, StudioReadyCopy, StudioReadyReaders, StudioReadySkill, StudioReadySkillOne } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../../format'

export type ReadyLanguage = StudioReadyCopy['language']
/** The language of a ready skill for somebody who reads the app in this one. */
export const languageFor = (language: string | null | undefined): ReadyLanguage => (/^de\b/i.test(language ?? '') ? 'de' : 'en')
export const LANGUAGE = { en: 'studio.skills.ready.language.en', de: 'studio.skills.ready.language.de' } as const satisfies Record<ReadyLanguage, string>

/** The branch of a project that gets a skill, until the person chooses another one: the one from which they came, the main one, or the first that they may change. Null: they may change none. */
export const branchToStart = (branches: readonly StudioBranch[], from: string | null): StudioBranch | null => {
  const open = branches.filter((branch) => branch.mayChange)
  return open.find((branch) => branch.id === from) ?? open.find((branch) => branch.isMain) ?? open[0] ?? null
}

export const AREA = {
  files: 'studio.skills.ready.area.files', letters: 'studio.skills.ready.area.letters', finance: 'studio.skills.ready.area.finance', it: 'studio.skills.ready.area.it', research: 'studio.skills.ready.area.research', people: 'studio.skills.ready.area.people',
} as const satisfies Record<StudioReadyArea, string>

/** What a search and an area find. A person searches in English or German, whatever the language of the app is. */
export function findReady(all: readonly StudioReadySkill[], search: string, area: StudioReadyArea | null): Found<StudioReadySkill> {
  const inArea = area === null ? all : all.filter(({ areas }) => areas.includes(area))
  return findProjects(inArea, search, ({ id, words: { en, de }, search: more }) => ({ title: `${en.title} ${de.title}`, description: `${en.line} ${en.when} ${de.line} ${de.when}`, words: `${more} ${id.replaceAll('-', ' ')}` }))
}

/** "fields.md", "examples/ (6)": what lies beside the text, and the programs by themselves. A folder with one file is that file. */
export function besideText(files: StudioReadySkillOne['files']['en']): { others: string[]; programs: string[] } {
  const others = files.filter(({ path, isProgram }) => path !== SKILL_TEXT && !isProgram).map(({ path }) => path)
  const folderOf = (path: string) => path.slice(0, path.indexOf('/') + 1)
  const inFolder = Map.groupBy(others, folderOf)
  return {
    others: [...new Set(others.map((path) => { const folder = folderOf(path); return folder === '' || inFolder.get(folder)!.length === 1 ? path : `${folder} (${formatNumber(inFolder.get(folder)!.length)})` }))],
    programs: files.filter(({ isProgram }) => isProgram).map(({ path }) => path),
  }
}

const KIND = { docx: 'studio.skills.ready.kind.docx', xlsx: 'studio.skills.ready.kind.xlsx', pptx: 'studio.skills.ready.kind.pptx', pdf: 'studio.skills.ready.kind.pdf' } as const
type Kind = keyof typeof KIND
export const kindsOf = (t: TFunction, kinds: readonly Kind[]): string => formatList(kinds.map((kind) => t(KIND[kind])))

/** What an agent needs beside the skill. Empty: only its model. */
export function needsWords(t: TFunction, { sees, tables, sources, writes }: StudioReadySkill['needs']): string[] {
  return [
    ...(sees ? [t('studio.skills.ready.needs.sees')] : []), ...(tables ? [t('studio.skills.ready.needs.tables')] : []), ...(sources ? [t('studio.skills.ready.needs.sources')] : []),
    ...(writes.length > 0 ? [t('studio.skills.ready.needs.writes', { kinds: kindsOf(t, writes) })] : []),
  ]
}

/** What one agent of a project cannot do yet, and the skill needs. Whether its model sees, nobody knows here. */
export function lacksWords(t: TFunction, { tables, sources, writes }: StudioReadySkill['needs'], agent: StudioReadyReaders['agents'][number]): string[] {
  const missing = writes.filter((kind) => !agent.writes.includes(kind))
  return [
    ...(tables && !agent.tables ? [t('studio.skills.ready.lacks.tables')] : []), ...(sources && !agent.sources ? [t('studio.skills.ready.lacks.sources')] : []),
    ...(missing.length > 0 ? [t('studio.skills.ready.lacks.writes', { kinds: kindsOf(t, missing) })] : []),
  ]
}

/** "with it 10 right" and "without it 6". With several runs of each case, of how many. */
export function measuredWords(t: TFunction, { of, with: right, without }: NonNullable<StudioReadySkill['measured']>, cases: number): { with: string; without: string } {
  const isOnce = of === cases
  return {
    with: isOnce ? t('studio.skills.ready.cases.with', { number: formatNumber(right) }) : t('studio.skills.ready.cases.withOf', { number: formatNumber(right), all: formatNumber(of) }),
    without: t('studio.skills.ready.cases.without', { number: formatNumber(without) }),
  }
}

/** "with one own change", or that nobody changed it. Null: this service does not know the version, so nobody can say it. */
export const ownWords = (t: TFunction, own: number | null): string | null =>
  own === null ? null : own === 0 ? t('studio.skills.ready.own.none') : t('studio.skills.ready.own.some', { count: own, number: formatNumber(own) })

/** A name that is free: "meeting-minutes-2". */
export function freeName(name: string, taken: readonly string[]): string {
  if (!taken.includes(name)) return name
  for (let at = 2; ; at++) {
    const next = `${name.slice(0, 60).replace(/-+$/, '')}-${at}`
    if (!taken.includes(next)) return next
  }
}

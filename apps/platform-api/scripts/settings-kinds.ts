/**
 * Writes the lists of docs/cloud/settings-api.md (CLI-10): every kind of setting with what a token can do to it, what only a person sets, and what has a scope
 * of its own. They come from the kinds themselves, and `src/modules/settings-api/__tests__/every-setting.test.ts` fails when the guide is not what this writes.
 *
 *   cd apps/platform-api && bun scripts/settings-kinds.ts
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { SETTINGS_AREAS, SETTINGS_KIND_NAMES, settingsScopes, SETTINGS_WHAT, type SettingsArea } from '@nexgile/platform-client'
import { settingsKind } from '@nexgile/platform-client/schemas/settings-kinds'
import { ELSEWHERE, KIND_WORDS, NOT } from '../src/modules/settings-api/kinds/words.ts'

export const SETTINGS_GUIDE = resolve(import.meta.dir, '../../../docs/cloud/settings-api.md')
const AREAS: Record<SettingsArea, string> = {
  general: 'The organisation',
  people: 'People, groups and roles',
  git: 'Git, repositories and reviews',
  secrets: 'Secrets',
  network: 'Network',
  tools: 'AI, sources and connected systems',
  budgets: 'Budgets and limits',
  rules: 'Rules, data and templates',
  workspaces: 'Environments, machines and automations',
  company_map: 'The company map',
}
const sentence = (text: string) => `${text[0]!.toUpperCase()}${text.slice(1)}.`
const code = (words: readonly string[]) => words.map((w) => `\`${w}\``).join(', ')

function kinds(): string {
  const out: string[] = []
  for (const area of SETTINGS_AREAS) {
    const { read, write } = settingsScopes(area)
    out.push(`### ${AREAS[area]}`, '', `Scopes: \`${read}\` and \`${write}\`.`, '', '| Kind | What it is | A token can | Never read back | What only a person does |', '| --- | --- | --- | --- | --- |')
    for (const kind of SETTINGS_KIND_NAMES) {
      const info = settingsKind(kind)
      if (info.area !== area) continue
      const { title, why } = KIND_WORDS[kind]
      const can = ['read', ...SETTINGS_WHAT.filter((what) => info.may.includes(what)).map((what) => ({ create: 'make', change: 'change', delete: 'delete' })[what])].join(', ')
      out.push(`| \`${kind}\` | ${title}${info.one ? '' : ' (several)'} | ${can}${info.isProtected ? ', with `settings_protected:write`' : ''} | ${code(info.writeOnly ?? []) || 'nothing'} | ${why ? sentence(why) : 'nothing'} |`)
    }
    out.push('')
  }
  return out.join('\n').trimEnd()
}
const table = (head: string[], rows: string[][]) => [`| ${head.join(' | ')} |`, `|${' --- |'.repeat(head.length)}`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n')

const LISTS: Record<string, () => string> = {
  kinds,
  person: () => table(['What', 'Why'], NOT.map(({ name, why }) => [name, sentence(why)])),
  elsewhere: () => table(['What', 'Scope'], ELSEWHERE.map(({ name, scope }) => [name, `\`${scope}\``])),
}

/** The guide with the lists of today. */
export function settingsGuide(text = readFileSync(SETTINGS_GUIDE, 'utf8')): string {
  return Object.entries(LISTS).reduce((all, [name, list]) => {
    const [begin, end] = [`<!-- begin ${name}: bun scripts/settings-kinds.ts -->\n`, `<!-- end ${name} -->`]
    const [from, to] = [all.indexOf(begin), all.indexOf(end)]
    if (from < 0 || to < from) throw new Error(`the guide has no place for the list "${name}"`)
    return `${all.slice(0, from + begin.length)}\n${list()}\n\n${all.slice(to)}`
  }, text)
}

if (import.meta.main) {
  writeFileSync(SETTINGS_GUIDE, settingsGuide())
  console.log(`wrote ${SETTINGS_GUIDE}`)
}

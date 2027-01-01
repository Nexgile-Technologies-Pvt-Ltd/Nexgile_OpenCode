/**
 * EVR-5: collects the texts that the app shows through `builtIn` (packages/shared/src/i18n/built-in.ts) into en.json: the errors of the AI service, the entries of the
 * directory, the recipes, the looks of a creation, the reports that the app writes for a thread, the skills that come with the app, what the platform says of a chat program that
 * is connected, what the check of a database says, what a token can set and what only a person, what stands in the field for a key, and the name of the plan. A text that is gone leaves every language.
 *
 *   bun run i18n:words            writes en.json; `bun run i18n:translate` does it first
 *   bun run i18n:words --check    only says what is not collected yet
 */
import { Glob, YAML } from 'bun'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import matter from 'gray-matter'
import { SLACK } from '../../apps/platform-api/src/cowork/chat/slack/kind'
import { TEAMS, TEAMS_PROBLEMS } from '../../apps/platform-api/src/cowork/chat/teams/kind'
import { SHOWN_WORDS } from '../../apps/platform-api/src/modules/settings-api/kinds/words'
import { CHECK_SAYS } from '../../packages/agent-runtime/src/connectors/sql/check-says'
import { ERROR_SENTENCES, ERROR_SENTENCES_PERSONAL } from '../../packages/shared/src/agent/error-sentences'
import { ERROR_DEFINITIONS } from '../../packages/shared/src/agent/errors'
import { ORG_PRESETS } from '../../packages/shared/src/config/provider-presets'
import { DECISION_PROVIDER_PRESETS } from '../../packages/shared/src/decisions/providers'
import { DESIGN_STYLES } from '../../packages/shared/src/artifacts/design-styles'
import { getBuiltinRegistry } from '../../packages/shared/src/catalog/builtin'
import { TRANSLATED_LANGUAGES } from '../../packages/shared/src/i18n/app-languages'
import { CURATED_MARKETPLACES } from '../../packages/shared/src/marketplaces'
import { BUILT_IN, BUILT_IN_AREAS, builtInKey, type BuiltInArea } from '../../packages/shared/src/i18n/built-in'
import { PERSONAL_SPACE_CONTEXT } from '../../packages/shared/src/i18n/contexts'
import { REPORTS_OF_THE_APP } from '../../packages/shared/src/threads/pane'
import { readLocale, writeLocale } from './files'
import { ROOT } from './scope'

const RESOURCES = resolve(ROOT, 'packages/agent-resources/resources')
const files = (pattern: string) => [...new Glob(pattern).scanSync(RESOURCES)].sort().map((path) => readFileSync(resolve(RESOURCES, path), 'utf8').replaceAll('\r\n', '\n'))

/** Every text once, by its key, which says where it is shown. */
export function builtInWords(): Record<string, string> {
  const recipes = files('workflow-recipes/*.yaml').map((text) => YAML.parse(text) as { title?: string; goal?: string; params?: { description?: string }[]; nodes?: { title?: string }[] })
  const texts: Record<BuiltInArea, Array<string | null | undefined>> = {
    '': [
      ...Object.values(ERROR_DEFINITIONS).flatMap(({ title, message, actions }) => [title, message, ...actions.map(({ label }) => label)]),
      ...Object.values(ERROR_SENTENCES),
      getBuiltinRegistry().name,
      ...getBuiltinRegistry().entries.flatMap((entry) => [entry.description, 'setup' in entry ? entry.setup : undefined]),
      ...CURATED_MARKETPLACES.map(({ description }) => description),
      ...recipes.flatMap(({ title, goal, params = [], nodes = [] }) => [title, goal, ...params.map(({ description }) => description), ...nodes.map((node) => node.title)]),
      ...DESIGN_STYLES.map(({ mood }) => mood),
      ...Object.values(REPORTS_OF_THE_APP),
      ...files('skills/*/SKILL.md').map((text) => matter(text).data.description as string | undefined),
    ],
    'settings.': [
      ...SHOWN_WORDS.map(({ text }) => text),
      // the plan of an installation that names none (apps/platform-api/src/modules/usage/quotas.ts)
      'Default',
      // "sk-..." shows how a key begins, the others say something
      ...[...ORG_PRESETS.map(({ placeholder }) => placeholder), ...Object.values(DECISION_PROVIDER_PRESETS).map(({ keyPlaceholder }) => keyPlaceholder)].filter((text) => text?.includes(' ')),
    ],
    'cowork.': [
      ...[SLACK, TEAMS].flatMap(({ rights, ways }) => [...rights.map(({ why }) => why), ...ways.flatMap(({ fields }) => fields.flatMap(({ label, hint, isLong }) => [hint, isLong ? label : undefined]))]),
      ...TEAMS_PROBLEMS,
      ...Object.values(CHECK_SAYS),
    ],
  }
  return Object.fromEntries([
    ...BUILT_IN_AREAS.flatMap((area) => [...new Set(texts[area])].filter((text) => text?.trim()).map((text) => [builtInKey(text!, area), text])),
    ...Object.entries(ERROR_SENTENCES_PERSONAL).map(([name, text]) => [`${builtInKey(ERROR_SENTENCES[name as keyof typeof ERROR_SENTENCES])}_${PERSONAL_SPACE_CONTEXT}`, text]),
    ...SHOWN_WORDS.flatMap(({ text, personal }) => (personal ? [[`${builtInKey(text, 'settings.')}_${PERSONAL_SPACE_CONTEXT}`, personal]] : [])),
  ]) as Record<string, string>
}

/** Writes the texts of today into en.json and takes those that are gone out of every language; says how many that were. */
export function collectBuiltInWords({ isCheck = false } = {}): { added: number; gone: number } {
  const words = builtInWords()
  const en = readLocale('en')
  // the words of a personal space have the key of the text that they stand for, so they can change under it
  const added = Object.keys(words).filter((key) => en[key] !== words[key])
  const gone = Object.keys(en).filter((key) => key.startsWith(BUILT_IN) && words[key] === undefined)
  if (isCheck || added.length + gone.length === 0) return { added: added.length, gone: gone.length }
  for (const key of added) en[key] = words[key]!
  for (const [language, texts] of [['en', en] as const, ...TRANSLATED_LANGUAGES.map((id) => [id, readLocale(id)] as const)]) {
    if (language !== 'en' && !gone.some((key) => texts[key] !== undefined)) continue
    for (const key of gone) delete texts[key]
    writeLocale(language, texts)
  }
  return { added: added.length, gone: gone.length }
}

if (import.meta.main) {
  const isCheck = process.argv.includes('--check')
  const { added, gone } = collectBuiltInWords({ isCheck })
  console.log(added + gone === 0 ? 'Every text is collected.' : `${added} new or changed texts, ${gone} are gone${isCheck ? ': run `bun run i18n:words`' : ''}.`)
}

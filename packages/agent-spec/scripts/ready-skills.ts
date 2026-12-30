/**
 * Writes the ready skills of `packages/agent-spec/ready-skills` (BLD-6) into modules below `src/skills/ready/files`, where Studio takes them from:
 *
 *   bun packages/agent-spec/scripts/ready-skills.ts           # write them
 *   bun packages/agent-spec/scripts/ready-skills.ts --check   # exit 1 when one is old
 *
 * A folder has `about.yaml` (its titles, what it needs, its version and what changed), `cases.yaml` (ten cases), the files of the skill in `en/` and in `de/`, and in `both/` those that
 * are the same in both. `measured.yaml` is written by `ready-skills-measure.ts`. The head of each `SKILL.md` says only its description: the rest of it comes from here.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import { splitMarkdown } from '../src/files/read.ts'
import { wordsOf } from '../src/files/bytes.ts'
import { READY_SKILL_IDS, type ReadySkillId } from '../src/skills/ready/ids.ts'
import type { ReadySkill, ReadySkillCase, ReadySkillFiles, ReadySkillLanguage } from '../src/skills/ready/index.ts'
import { filesOf } from './check-folder.ts'

export const SKILLS_FOLDER = join(import.meta.dir, '../ready-skills')
const OUT = join(import.meta.dir, '../src/skills/ready/files')
const LANGUAGES = ['en', 'de'] as const satisfies readonly ReadySkillLanguage[]

const Version = z.string().regex(/^\d{1,3}\.\d{1,3}$/)
const Words = z.strictObject({ title: z.string().min(1).max(60), line: z.string().min(1).max(70), when: z.string().min(1).max(160) })
const About = z.strictObject({
  version: Version,
  areas: z.array(z.enum(['files', 'letters', 'finance', 'it', 'research', 'people'])).min(1).max(2),
  needs: z.strictObject({ sees: z.literal(true).optional(), tables: z.literal(true).optional(), sources: z.literal(true).optional(), writes: z.array(z.enum(['docx', 'xlsx', 'pptx', 'pdf'])).min(1).optional() }).default({}),
  en: Words, de: Words, words: z.string().min(1),
  changes: z.array(z.strictObject({ version: Version, what: z.string().min(1).max(200) })).min(1),
})
const Case = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/), title: z.string().min(1).max(120), in: z.string().regex(/^[a-z]{2}$/), says: z.string().min(1),
  files: z.array(z.strictObject({ name: z.string().min(1), text: z.string().min(1) })).min(1).optional(),
  has: z.array(z.string().min(1)).min(1).optional(), has_not: z.array(z.string().min(1)).min(1).optional(), judge: z.array(z.string().endsWith('?')).min(1).optional(),
})
const Measured = z.strictObject({ version: Version, model: z.string(), judge: z.string(), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), cases: z.int(), runs: z.int(), with: z.int(), without: z.int() })

export function readReadySkill(id: ReadySkillId): { skill: ReadySkill; content: ReadySkillFiles } {
  const folder = join(SKILLS_FOLDER, id)
  const yaml = (name: string): unknown => parse(readFileSync(join(folder, name), 'utf8'))
  const { words: search, en, de, ...about } = About.parse(yaml('about.yaml'))
  if (about.changes[0]!.version !== about.version) throw new Error(`${id}: "changes" begins with ${about.changes[0]!.version}, and the skill has the version ${about.version}.`)
  const cases = z.array(Case).parse(yaml('cases.yaml')) as ReadySkillCase[]
  const measured = existsSync(join(folder, 'measured.yaml')) ? Measured.parse(yaml('measured.yaml')) : null
  const both = existsSync(join(folder, 'both')) ? [...filesOf(join(folder, 'both'))] : []
  const inLanguage = (language: ReadySkillLanguage): Record<string, string> => {
    const files = [...filesOf(join(folder, language)), ...both].map(([path, bytes]): [string, string] => [path, wordsOf(bytes).replaceAll('\r\n', '\n')])
    if (new Set(files.map(([path]) => path)).size !== files.length) throw new Error(`${id}: a file stands in "both" and in "${language}".`)
    return Object.fromEntries(files.map(([path, content]): [string, string] => {
      if (path !== 'SKILL.md') return [path, content]
      const parts = splitMarkdown(content)
      const head = z.strictObject({ description: z.string() }).parse(parts && parse(parts.head))
      const whole = { name: id, description: head.description, license: 'Apache-2.0', metadata: { from: 'Nexgile', version: about.version, language } }
      return [path, `---\n${stringify(whole, { lineWidth: 0 })}---\n\n${content.slice(parts!.bodyStart).trimStart()}`]
    }).sort(([a], [b]) => (a === 'SKILL.md' ? -1 : b === 'SKILL.md' ? 1 : a < b ? -1 : 1)))
  }
  const files = { en: inLanguage('en'), de: inLanguage('de') }
  const programs = Object.keys(files.en).filter((path) => path.startsWith('scripts/'))
  return { skill: { id, ...about, words: { en, de }, search, programs, cases: cases.length, measured: measured?.version === about.version ? measured : null }, content: { files, cases } }
}

const HEAD = '// Written by packages/agent-spec/scripts/ready-skills.ts from packages/agent-spec/ready-skills. Change the files there.\n'
/** The modules by their paths. */
export function readySkillModules(): Map<string, string> {
  const read = READY_SKILL_IDS.map(readReadySkill)
  const modules = new Map(read.map(({ skill, content }) => [`${skill.id}.ts`, `${HEAD}import type { ReadySkillFiles } from '../index.ts'\n\nexport default ${JSON.stringify(content, null, 1)} as ReadySkillFiles\n`]))
  modules.set('shelf.ts', `${HEAD}import type { ReadySkill } from '../index.ts'\n\nexport const SHELF: readonly ReadySkill[] = [\n${read.map(({ skill }) => `  ${JSON.stringify(skill)},\n`).join('')}]\n`)
  modules.set('index.ts', `${HEAD}import type { ReadySkillId } from '../ids.ts'\nimport type { ReadySkillFiles } from '../index.ts'\n\nexport const READY_SKILL_FILES: Readonly<Record<ReadySkillId, () => Promise<{ default: ReadySkillFiles }>>> = {\n${READY_SKILL_IDS.map((id) => `  '${id}': () => import('./${id}.ts'),\n`).join('')}}\n`)
  return modules
}

if (import.meta.main) {
  const modules = readySkillModules()
  if (process.argv.includes('--check')) {
    const old = [...modules].filter(([name, text]) => !existsSync(join(OUT, name)) || readFileSync(join(OUT, name), 'utf8') !== text).map(([name]) => name)
    const more = readdirSync(OUT).filter((name) => !modules.has(name))
    if (old.length + more.length > 0) {
      console.error(`Old: ${[...old, ...more].join(', ')}. Run bun packages/agent-spec/scripts/ready-skills.ts and commit the result.`)
      process.exit(1)
    }
  } else {
    mkdirSync(OUT, { recursive: true })
    for (const [name, text] of modules) writeFileSync(join(OUT, name), text)
    console.log(`${READY_SKILL_IDS.length} skills written.`)
  }
}

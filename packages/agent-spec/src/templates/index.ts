/**
 * Five ways to let agents work, each a whole package on the made-up systems (TMS-2). docs/agents/templates.md says when to take which one,
 * and how each of them does beside one agent alone.
 *
 *   const files = await templateFiles('maker-reviewer', 'new-suppliers')
 *
 * The packages lie in `packages/agent-spec/templates`. `scripts/templates.ts` writes them into `files/`, so that a browser and a compiled
 * program have them, and each only when it is asked for.
 */
import { type Migration, migratePackage } from '../files/migrate.ts'
import type { PackageFiles } from '../files/read.ts'
import { onOneLine } from '../files/scalar.ts'

export interface Template {
  id: TemplateId
  title: string
  /** What it is, in one sentence. */
  description: string
  when: string
  whenNot: string
}

export const TEMPLATE_IDS = ['fixed-flow', 'supervisor', 'side-by-side', 'maker-reviewer', 'handover'] as const
export type TemplateId = (typeof TEMPLATE_IDS)[number]

export const TEMPLATES: readonly Template[] = [
  {
    id: 'fixed-flow',
    title: 'Fixed flow',
    description: 'Code does the steps, and an agent works at one of them.',
    when: 'You can write down the steps before the case begins.',
    whenNot: 'What to look at next depends on what was found.',
  },
  {
    id: 'supervisor',
    title: 'Supervisor with helpers',
    description: 'One agent leads the case and asks its helpers, which look things up at the same time.',
    when: 'There is much to read, and it falls into parts that need nothing of each other.',
    whenNot: 'One agent can read everything in a few calls.',
  },
  {
    id: 'side-by-side',
    title: 'Side by side with a check',
    description: 'Each item has an agent of its own, and code checks every result before they come together.',
    when: 'Many equal items arrive together, and none of them needs to know about the others.',
    whenNot: 'The items have to be compared with each other.',
  },
  {
    id: 'maker-reviewer',
    title: 'Maker and reviewer',
    description: 'One agent makes something, and another one compares it with the source before anything happens.',
    when: 'A mistake is costly, and somebody who sees the source can find it.',
    whenNot: 'A rule can find the mistake. Then write the rule.',
  },
  {
    id: 'handover',
    title: 'Handover',
    description: 'The first agent does what it can, and hands the rest to an agent with other rights. The case has one owner at a time.',
    when: 'Another department goes on, or other rights are needed.',
    whenNot: 'Both may see and do the same. Then one agent does both.',
  },
]

const FILES: Readonly<Record<TemplateId, () => Promise<{ default: Readonly<Record<string, string>> }>>> = {
  'fixed-flow': () => import('./files/fixed-flow.ts'),
  supervisor: () => import('./files/supervisor.ts'),
  'side-by-side': () => import('./files/side-by-side.ts'),
  'maker-reviewer': () => import('./files/maker-reviewer.ts'),
  handover: () => import('./files/handover.ts'),
}

export const isTemplateId = (id: string): id is TemplateId => (TEMPLATE_IDS as readonly string[]).includes(id)

/** The files of a template. `name`: what the new package is called. It has to be a name that a package can have. */
export async function templateFiles(id: TemplateId, name: string = id): Promise<PackageFiles> {
  const { default: files } = await FILES[id]()
  return newPackage(files, id, name)
}

/** The texts of a template as a package of this name, in the newest format, also when the template was written for an older one. */
export function newPackage(texts: Readonly<Record<string, string>>, id: string, name: string, migrations?: readonly Migration[]): PackageFiles {
  const encoder = new TextEncoder()
  const files = new Map(Object.entries(texts).map(([path, text]) => [path, encoder.encode(path === 'agent-package.yaml' ? text.replace(`\nname: ${id}\n`, `\nname: ${onOneLine(name, false)}\n`) : text)]))
  const migrated = migratePackage(files, migrations)
  if (!migrated.ok) throw new Error(`The template "${id}": ${migrated.problems.map(({ message }) => message).join(' ')}`)
  return migrated.files
}

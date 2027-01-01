/** The program of a judge as a file of a project (EVA-5): how it is called there, what the project has set for it, and whether something else uses it too. Pure. */
import { idFrom } from '@nexgile/agent-spec/edit'
import { filePath, type JudgeValues, type PackageJudge } from '@nexgile/agent-spec/schema'
import { pathOf, readJudge, scriptOf } from './file.ts'
import type { FromLibrary } from './library.ts'

type Texts = ReadonlyArray<readonly [path: string, content: string]>
type Code = NonNullable<PackageJudge['code']>
export type FilesBeside = Array<readonly [path: string, content: string | null]>

/** Another judge or a step of a workflow has the same program. A file that nobody can read is looked at by its words. */
export function isUsedElsewhere(files: Texts, path: string, { language, script }: Code): boolean {
  const names = new RegExp(`\\bscript:\\s*["']?${script}["']?(?![\\w-])`)
  return files.some(([at, content]) => {
    if (at === path || !names.test(content)) return false
    if (at.startsWith('workflows/')) return true
    const judge = at.startsWith('judges/') && at.endsWith('.yaml') ? readJudge(at.slice('judges/'.length, -'.yaml'.length), content) : null
    return judge?.code?.script === script && judge.code.language === language
  })
}

/** The file of the program that this judge had, when nothing needs it any more. */
export const replacedBy = (files: Texts, path: string, here: PackageJudge | null, next?: string): FilesBeside =>
  here?.code && scriptOf(here.code) !== next && !isUsedElsewhere(files, path, here.code) ? [[scriptOf(here.code), null]] : []

/** A list stays a list, and yes or no stays that. A text and a number are one sort: `0.01` can only be written as a text in a package, and `1` is a number. */
const sortOf = (value: unknown): 'list' | 'yes_no' | 'one' => (Array.isArray(value) ? 'list' : typeof value === 'boolean' ? 'yes_no' : 'one')

/** What the project has set for the program, where the version of the library still has a value with this name and of this sort. */
function valuesHere(theirs: JudgeValues | undefined, here: PackageJudge | null, from: FromLibrary | null): JudgeValues | undefined {
  if (!theirs) return undefined
  const [mine, before] = [here?.code?.values ?? {}, from?.theirs?.code?.values ?? {}]
  const isSet = (name: string): boolean => Object.hasOwn(mine, name) && sortOf(mine[name]) === sortOf(theirs[name]) && !Bun.deepEquals(mine[name], before[name])
  return Object.fromEntries(Object.entries(theirs).map(([name, value]) => [name, isSet(name) ? mine[name]! : value]))
}

/** The program of the library in a project: under the name that it has there already, or else under a free one. */
export function programHere(name: string, theirs: Code, text: string, files: Texts, here: PackageJudge | null, from: FromLibrary | null): { code: Code; files: FilesBeside } {
  const path = pathOf(name)
  const { language } = theirs
  const before = here?.code?.language === language && !isUsedElsewhere(files, path, here.code) ? here.code.script : null
  const [head, tail] = filePath(language, '\n').split('\n') as [string, string]
  const taken = new Set(files.flatMap(([at]) => (at.startsWith(head) && at.endsWith(tail) ? [at.slice(head.length, -tail.length)] : [])))
  const script = before ?? idFrom(name, name, taken)
  const values = valuesHere(theirs.values, here, from)
  const code = { ...theirs, script, ...(values && { values }) }
  return { code, files: [[scriptOf(code), text], ...replacedBy(files, path, here, scriptOf(code))] }
}

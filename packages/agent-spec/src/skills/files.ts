/** The files beside the text of a skill, as the model hears of them: in the instructions of an agent that always reads the text, and when it opens one. */
import { isNoText, sizeOfWords } from '../files/bytes.ts'
import { skillOfFile, type ScriptLanguage } from '../schema/index.ts'
import { languageOfProgram } from './look.ts'

export interface FileBeside {
  /** Below the folder of the skill: `references/tone.md`. */
  path: string
  /** As the package holds it: a text, or bytes behind a mark (`isNoText` of `../files`). */
  content: string
}

/** Those of one skill among the files of all skills of a package, by their paths. */
export const filesBeside = (skillFiles: Readonly<Record<string, string>>, name: string): FileBeside[] =>
  Object.entries(skillFiles)
    .flatMap(([id, content]) => {
      const { skill, path } = skillOfFile(id)
      return skill === name ? [{ path, content }] : []
    })
    .sort((a, b) => (a.path < b.path ? -1 : 1))

/** An agent opens a skill, and a file of it, with a call of a tool. One that could call none (`max_tool_calls: 0`) gets so many in a step when it is given a skill: its text, files and programs. */
export const CALLS_FOR_SKILLS = 5

/** The programs that a sealed box can run. Every other one can be read. */
export const programsAmong = (files: readonly FileBeside[]): Array<{ path: string; language: ScriptLanguage; content: string }> =>
  files.flatMap(({ path, content }) => {
    const language = isNoText(content) ? null : languageOfProgram(path)
    return language === null ? [] : [{ path, language, content }]
  })

export const sizeInWords = (bytes: number): string => (bytes < 1024 ? `${bytes} bytes` : bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)

const LANGUAGE_WORDS: Record<ScriptLanguage, string> = { python: 'Python', javascript: 'JavaScript' }

/** `reads`: what gives a file, such as `this tool`. `runs`: how the tool is called that starts a program, or null when there is none. */
export function filesInWords(files: readonly FileBeside[], { reads, runs }: { reads: string; runs: string | null }): string {
  const programs = new Map(programsAmong(files).map(({ path, language }) => [path, language]))
  const lines = files.map(({ path, content }) => {
    const language = programs.get(path)
    const what = language !== undefined && runs !== null ? `, a program in ${LANGUAGE_WORDS[language]} that "${runs}" can start` : isNoText(content) ? ', no text' : ''
    return `- ${path} (${sizeInWords(sizeOfWords(content))}${what})`
  })
  return `Its files, which ${reads} gives you by their path in "file":\n\n${lines.join('\n')}`
}

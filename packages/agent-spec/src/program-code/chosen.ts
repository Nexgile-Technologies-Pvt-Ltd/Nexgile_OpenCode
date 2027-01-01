/** What somebody has chosen on a page "Use it from a program" (TLK-3), as it stands in its address in the Console and in Studio, and the lines around an example. */
import { CODE_WAYS, type CodeWay } from './call.ts'
import type { Shell } from './curl.ts'
import { CODE_LANGUAGES, type CodeLanguage, MCP_KITS } from './names.ts'

export const SHELLS = ['sh', 'powershell'] as const satisfies readonly Shell[]
export interface Chosen {
  way: CodeWay
  language: CodeLanguage
  shell: Shell
  /** The workflow that was chosen for an agent with which nobody talks. */
  workflow: string | null
}
/** What stands in the address. `isWindows`: what the browser says about the computer. */
export function chosenIn(query: URLSearchParams, isWindows: boolean): Chosen {
  const oneOf = <T extends string>(all: readonly T[], name: string): T | undefined => all.find((one) => one === query.get(name))
  return { way: oneOf(CODE_WAYS, 'way') ?? CODE_WAYS[0], language: oneOf(CODE_LANGUAGES, 'in') ?? CODE_LANGUAGES[0], shell: oneOf(SHELLS, 'shell') ?? (isWindows ? 'powershell' : 'sh'), workflow: query.get('workflow') }
}
export const queryOf = ({ way, language, shell, workflow }: Chosen): string => `?${new URLSearchParams({ way, in: language, shell, ...(workflow !== null && { workflow }) }).toString()}`

/** The line that puts the key where the example looks for it. */
export const setLine = (shell: Shell, variable: string): string => (shell === 'sh' ? `export ${variable}='…'` : `$env:${variable} = '…'`)

type Written = keyof typeof MCP_KITS
const RUNS: Readonly<Record<Written, (file: string) => string>> = { python: (file) => `python ${file}`, typescript: (file) => `node ${file}`, java: (file) => `java -cp "libs/*" ${file}`, csharp: () => 'dotnet run' }
export const runLine = (language: Written, file: string): string => RUNS[language](file)
/** What installs the kit for MCP. In Java it is the name for the build. */
export function kitLine(language: Written): string {
  const { name, version } = MCP_KITS[language]
  return { python: `pip install ${name}==${version}`, typescript: `npm install ${name}@${version}`, java: `${name}:${version}`, csharp: `dotnet add package ${name} --version ${version}` }[language]
}
/** C# has a project around its file. */
export const projectLine = (listens: boolean): string => `dotnet new ${listens ? 'web' : 'console'}`

/** Which programs of a package its work needs, and which ones only its judges are, beside the work (EVA-5). */
import type { AgentPackage } from './package.ts'
import { SCRIPT_LANGUAGES, type ScriptLanguage } from './script-words.ts'
import { walkSteps } from './workflows.ts'

type Has = Pick<AgentPackage, 'workflows' | 'judges' | ScriptLanguage>
const nameOf = ({ language, script }: { language: ScriptLanguage; script: string }): string => `${language}/${script}`

/** The judges that a step asks while a case is worked on: the answer is made better until they are content. */
export function judgesOfWork({ workflows }: Pick<AgentPackage, 'workflows'>): ReadonlySet<string> {
  const asked = new Set<string>()
  for (const workflow of Object.values(workflows)) walkSteps(workflow, (step) => void (step.kind === 'improve' && 'judges' in step.score && step.score.judges.forEach((id) => asked.add(id))))
  return asked
}

/**
 * The programs without which no case is worked on otherwise, by their names in each language: all but those that are only judges of tests and of work that is over. An area that lets no code
 * run can have a package whose judges alone are programs. They judge nothing there, and say so.
 */
export function scriptsOfWork(pkg: Has): Record<ScriptLanguage, string[]> {
  const [needed, ofJudges, asked] = [new Set<string>(), new Set<string>(), judgesOfWork(pkg)]
  for (const workflow of Object.values(pkg.workflows)) walkSteps(workflow, (step) => void (step.kind === 'script' && needed.add(nameOf(step))))
  for (const { id, code } of Object.values(pkg.judges)) if (code) (asked.has(id) ? needed : ofJudges).add(nameOf(code))
  const of = (language: ScriptLanguage): string[] => Object.keys(pkg[language]).filter((script) => needed.has(nameOf({ language, script })) || !ofJudges.has(nameOf({ language, script })))
  return Object.fromEntries(SCRIPT_LANGUAGES.map((language) => [language, of(language)])) as Record<ScriptLanguage, string[]>
}

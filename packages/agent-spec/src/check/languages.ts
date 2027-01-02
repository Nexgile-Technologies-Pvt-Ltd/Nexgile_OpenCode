/** LANGUAGE_IN_INSTRUCTIONS: "always answer in German" stands where a model can forget it, and not where a program sees to it (docs/agents/their-language.md). */
import { filePath, toolOf } from '../schema/index.ts'
import { languagesAskedFor, nameOfLanguage } from '../written-in/index.ts'
import { type Add, HERE } from './finding.ts'
import type { Known } from './known.ts'

export function checkLanguages(known: Known, add: Add): void {
  for (const agent of Object.values(known.pkg.agents)) {
    // what goes to another step of the workflow is no letter
    if (agent.languages || !(agent.chat || agent.tools.some((tool) => toolOf(tool).kind === 'action'))) continue
    const named = languagesAskedFor(agent.instructions)
    if (named.length === 0) continue
    add({
      code: 'LANGUAGE_IN_INSTRUCTIONS', file: filePath('agents', agent.id), path: ['instructions'],
      message: `The instructions of the agent "${agent.id}" say that it writes in ${named.map((one) => nameOfLanguage(one)).join(' or ')}, and no program looks whether it does.`,
      fix: `Write "languages: { only: [${named.join(', ')}] }" into the file of the agent, and take the sentence out ${HERE}. Whoever writes in another language gets ${nameOfLanguage(named[0]!)} then.`,
    })
  }
}

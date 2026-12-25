/** Agents that search in documents: what the Runtime makes of their answer and of their actions, said before the release (docs/agents/knowledge.md). */
import { filePath, hasComparable, toolOf, useOf, type Agent } from '../schema/index.ts'
import { HERE, listed, type Add } from './finding.ts'
import type { Known } from './known.ts'

export function checkDocuments(known: Known, add: Add): void {
  for (const agent of Object.values(known.pkg.agents)) checkAgent(known, agent, add)
}

function checkAgent(known: Known, agent: Agent, add: Add): void {
  const file = filePath('agents', agent.id)
  const searches = agent.tools.flatMap((ref) => {
    const { kind, id } = toolOf(ref)
    const read = kind === 'read' ? known.read(id) : undefined
    const use = read ? useOf(read) : null
    return use === null ? [] : [{ ref, use }]
  })
  const decides = searches.find(({ use }) => use === 'decide')
  if (decides && !hasComparable(agent.output)) {
    add({
      code: 'DECISION_NOT_COMPARED', file, path: ['output'],
      message: `The agent "${agent.id}" decides by documents (${decides.ref}), and its answer has only free texts. Nobody can say whether a free text agrees with a document.`,
      fix: `Add a field for what is decided to "output" ${HERE}: a number, an amount, a day, a choice (enum) or yes and no. Or let the read say "use: explain", when a person reads the answer.`,
    })
  }
  if (searches.length === 0) return
  // a person looks at the others anyway
  const alone = known.actionsOf(agent).filter((id) => known.action(id) && known.action(id)!.approval.when !== 'always')
  if (alone.length === 0) return
  const refs = alone.map((id) => `action:${id}`)
  add({
    code: 'ACTS_ON_DOCUMENTS', file, path: ['tools', agent.tools.findIndex((ref) => refs.includes(ref))],
    message: `The agent "${agent.id}" searches in documents (${listed(searches.map(({ ref }) => ref), 5)}) and acts itself (${listed(refs, 5)}). Its answer is held to the documents only at its end, so what it does before waits for a person.`,
    fix: `Take ${listed(refs, 5)} out of "tools" ${HERE}, and let the next step of the workflow act by the answer of the agent. Or leave it so, when a person shall look each time.`,
  })
}

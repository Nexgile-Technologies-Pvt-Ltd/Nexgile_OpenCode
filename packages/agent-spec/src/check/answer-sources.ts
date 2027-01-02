/** Answers whose sentences have to rest on what was read (docs/agents/sources-of-answers.md): only a text has sentences. */
import { type Agent, type AnswerSources, type DataSchema, filePath, holdsAnswer } from '../schema/index.ts'
import { type Add, HERE } from './finding.ts'
import type { Known } from './known.ts'

/** Whether somebody can write a sentence in it. */
export function hasText(schema: DataSchema): boolean {
  if (schema.type === 'string') return schema.enum === undefined && schema.format === undefined
  if (schema.type === 'array') return hasText(schema.items)
  return schema.type === 'object' && Object.values(schema.properties).some(hasText)
}

export function checkAnswerSources(known: Known, add: Add): void {
  const look = (agent: Agent, sources: AnswerSources | undefined, file: string, path: Array<string | number>): void => {
    if (!holdsAnswer(sources) || agent.chat || hasText(agent.output)) return
    add({
      code: 'NO_SENTENCES_TO_HOLD', file, path,
      message: sources?.every_sentence ? `Every sentence of the agent "${agent.id}" needs a source, and its answer has no field with a text.` : sources?.what_was_done ? `What the agent "${agent.id}" says that was done has to be true, and its answer has no field with a text.` : `The agent "${agent.id}" has to answer everything that is asked, and its answer has no field with a text.`,
      fix: `Take "sources" out ${HERE}, or give "output" in ${filePath('agents', agent.id)} a field with a text, such as "reason".`,
    })
  }
  for (const agent of Object.values(known.pkg.agents)) look(agent, agent.sources, filePath('agents', agent.id), ['sources'])
  for (const workflow of Object.values(known.pkg.workflows))
    for (const { step, path } of known.stepsOf(workflow)) {
      const agent = step.kind === 'agent' ? known.agent(step.agent) : undefined
      if (step.kind === 'agent' && agent) look(agent, step.sources, filePath('workflows', workflow.id), [...path, 'sources'])
    }
}

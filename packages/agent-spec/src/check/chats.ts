/** Agents that people talk with: what a workflow around them would decide has to stand in the files of the agent and its tools (docs/agents/conversations.md). */
import { filePath, limitsOf, type Agent } from '../schema/index.ts'
import { HERE, listed, type Add } from './finding.ts'
import type { Known } from './known.ts'

export function checkChats(known: Known, add: Add): void {
  for (const agent of Object.values(known.pkg.agents)) {
    if (!agent.chat) continue
    checkActions(known, agent, add)
    checkMemories(known, agent, add)
    checkPromptValues(agent, add)
    checkTemplateValues(agent, add)
  }
}

function checkActions(known: Known, agent: Agent, add: Add): void {
  const said = new Set<string>()
  for (const member of known.teamOf(agent)) {
    const free = known.actionsOf(member).filter((id) => {
      const action = known.action(id)
      return !said.has(id) && action !== undefined && action.approval.when === 'never' && limitsOf(action).length === 0
    })
    for (const id of free) {
      said.add(id)
      const at = agent.tools.indexOf(`action:${id}`)
      const file = filePath('actions', id)
      add({
        code: 'CHAT_ACTS_FREELY', file: filePath('agents', agent.id),
        path: at >= 0 ? ['tools', at] : ['team', 'helpers', agent.team!.helpers.findIndex((helper) => helper.agent === member.id), 'agent'],
        message: `People can talk with the agent "${agent.id}", and ${member === agent ? 'it' : `its helper "${member.id}"`} can use the action "${id}", which has no limit and needs no approval. Nothing would hold it up in a conversation.`,
        fix: `Write a limit into ${file}: { count_of: actions, max: 5, per: day, for: person }. Or an approval: { when: always, by: role:finance-lead, deadline: 48h, stand_in: role:finance-head }. Or take "chat" out of ${filePath('agents', agent.id)}.`,
      })
    }
  }
}

/** The same holds for the values of the prompts in its instructions. A helper gets them from the agent that asks it. */
function checkPromptValues({ id, prompts = [] }: Agent, add: Add): void {
  for (const [index, { read, with: given = {} }] of prompts.entries()) {
    for (const [name, text] of Object.entries(given)) {
      if (!text.includes('${')) continue
      add({
        code: 'CHAT_WITHOUT_INPUT', file: filePath('agents', id), path: ['prompts', index, 'with', name],
        message: `People can talk with the agent "${id}", and the value "${name}" of the prompt "${read}" comes from its input. Nobody gives an input in a conversation, so the value would be missing.`,
        fix: `Write a fixed text for "${name}" ${HERE}, or take "chat" out. Or make a second agent for conversations, without this value.`,
      })
    }
  }
}

/** The same holds for a template that an agent fills. */
function checkTemplateValues({ id, write_files }: Agent, add: Add): void {
  for (const [index, { template, name, with: given = {} }] of (write_files?.templates ?? []).entries()) {
    const field = name.includes('${') ? ['name'] : Object.entries(given).flatMap(([one, value]) => (JSON.stringify(value).includes('${') ? [['with', one]] : []))[0]
    if (field === undefined) continue
    add({
      code: 'CHAT_WITHOUT_INPUT', file: filePath('agents', id), path: ['write_files', 'templates', index, ...field],
      message: `People can talk with the agent "${id}", and ${field.length === 1 ? 'the name of the file' : `"${field[1]}"`} for the template "${template}" comes from its input. Nobody gives an input in a conversation, so the file could not be written.`,
      fix: `Write a fixed ${field.length === 1 ? 'name' : `value for "${field[1]}"`} ${HERE}, or a place in the template that the agent fills itself: {{free ${field.at(-1)!}}}. Or make a second agent for conversations, without this template.`,
    })
  }
}

/** A conversation gives no input, neither to the agent nor through it to a helper whose memory needs to know whom it is about. */
function checkMemories(known: Known, agent: Agent, add: Add): void {
  const about = known.teamOf(agent).flatMap(({ id, memory }) => (memory?.about === undefined ? [] : [{ id, field: memory.about }]))
  if (about.length === 0) return
  const file = filePath('agents', agent.id)
  const own = about.find(({ id }) => id === agent.id)
  add({
    code: 'CHAT_WITHOUT_INPUT', file, path: ['chat'],
    message: `People can talk with the agent "${agent.id}", and ${own ? `its memory is about "${own.field}"` : `the memory of ${listed(about.map(({ id }) => id), 5)} is about a field that it hands over`}. Nobody gives an input in a conversation, so nobody could say whose memory it is.`,
    fix: `Take "chat" out ${HERE}, or "about" out of the memory in ${listed(about.map(({ id }) => filePath('agents', id)), 5)}: then all cases of the area share one memory. Or make a second agent for conversations, without this memory.`,
  })
}

/** Agents that people talk with: what a workflow around them would decide has to stand in the files of the agent and its tools (docs/agents/conversations.md). */
import { filePath, limitsOf, saidInTest, type Agent } from '../schema/index.ts'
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

/** Tests of a conversation (`talk`). That people can talk with the agent at all is looked at with the wishes of simulated users. */
export function checkTalks(known: Known, add: Add): void {
  for (const test of Object.values(known.pkg.tests)) {
    const agent = test.talk && test.agent !== undefined ? known.agent(test.agent) : undefined
    if (!agent?.chat) continue
    const { person } = test
    const [file, of] = [filePath('tests', test.id), filePath('agents', agent.id)]
    const open = agent.chat.open_to
    if (person && !person.roles?.some((role) => open.includes(role))) {
      add({ code: 'TALK_NOT_POSSIBLE', file, path: ['person', ...(person.roles ? ['roles'] : [])], message: `The person of the test may not talk with the agent "${agent.id}": it is open to ${listed(open)}.`, fix: `Give the person one of these roles ${HERE}, or add the role to "open_to" in ${of}.` })
    }
    const reads = new Set(known.teamOf(agent).flatMap((member) => member.tools))
    saidInTest(test).forEach(({ answer }, index) => answer?.sources?.forEach((source, at) => {
      const read = source.slice('read:'.length)
      // another part of the check says that there is no such read
      if (reads.has(source) || known.is('reads', read) !== 'there') return
      add({ code: 'TALK_NOT_POSSIBLE', file, path: ['talk', index, 'answer', 'sources', at], message: `The agent "${agent.id}" cannot use "${source}", so no answer of it can rest on it.`, fix: `Take a read that stands in "tools" of ${of}, or add this one there.` })
    }))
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
        path: at >= 0 ? ['tools', at] : ['team', 'helpers', known.placeInTeam(agent, member.id), 'agent'],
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

/** The same holds for a template that an agent fills, and for a file in the shape of the package. */
function checkTemplateValues({ id, write_files }: Agent, add: Add): void {
  const files = [
    ...(write_files?.templates ?? []).map((one, index) => ({ ...one, at: ['templates', index], says: `the template "${one.template}"`, instead: 'a place in the template that the agent fills itself: {{free $}}' })),
    ...(write_files?.data ?? []).map((one, index) => ({ ...one, at: ['data', index], says: `the file "${one.id}"`, instead: 'take "$" out of "with", and the agent says it itself' })),
  ]
  for (const { name, with: given = {}, at, says, instead } of files) {
    const field = name.includes('${') ? ['name'] : Object.entries(given).flatMap(([one, value]) => (JSON.stringify(value).includes('${') ? [['with', one]] : []))[0]
    if (field === undefined) continue
    add({
      code: 'CHAT_WITHOUT_INPUT', file: filePath('agents', id), path: ['write_files', ...at, ...field],
      message: `People can talk with the agent "${id}", and ${field.length === 1 ? 'the name' : `"${field[1]}"`} for ${says} comes from its input. Nobody gives an input in a conversation, so the file could not be written.`,
      fix: `Write a fixed ${field.length === 1 ? 'name' : `value for "${field[1]}"`} ${HERE}${field.length === 1 ? '' : `, or ${instead.replaceAll('$', field.at(-1)!)}`}. Or make a second agent for conversations, without this file.`,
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

/**
 * Agents for people without an account (docs/agents/public-agents.md). Everybody on the internet can write to such an agent, and try all day
 * what it gives away. So the package names each tool for it, and what says something about a person needs a proof first.
 */
import { toolNeedsPerson } from '../changes/person-need.ts'
import { atPath, isSaidBefore, personalIn, visitorsAgents } from '../public-agents/index.ts'
import {
  type Agent, BELOW, filePath, type ProblemPath, PUBLIC_LANGUAGES, type PublicAgent, type Read, toolOf, USUAL_BELOW, VISITOR_ROLE, type Workflow,
  holdsAnswer,
} from '../schema/index.ts'
import { type Add, HERE, listed } from './finding.ts'
import type { Known } from './known.ts'

type Visited = Agent & { chat: NonNullable<Agent['chat']> & { public: PublicAgent } }

export function checkPublicAgents(known: Known, add: Add): void {
  const agents = visitorsAgents(known.pkg)
  if (agents.length === 0) return
  for (const agent of agents) {
    checkOpenTo(agent, add)
    checkMore(agent, add)
    checkNamed(agent, add)
    checkTools(known, agent, add)
    checkWords(agent, add)
    checkHandOver(known, agent, add)
  }
  checkDeciders(known, agents[0]!, add)
}

const AT = ['chat', 'public'] as const

function checkOpenTo({ id, chat }: Visited, add: Add): void {
  if (chat.open_to.length === 1 && chat.open_to[0] === VISITOR_ROLE) return
  add({
    code: 'PUBLIC_FOR_OTHERS', file: filePath('agents', id), path: ['chat', 'open_to'],
    message: `The agent "${id}" is made for people without an account, and "open_to" names ${listed(chat.open_to, 5)}. Who has no account has the role "${VISITOR_ROLE}" and no other.`,
    fix: `Write open_to: [${VISITOR_ROLE}] ${HERE}. For people of the company, make a second agent with tools of its own.`,
  })
}

/** What an agent can have beside its tools, and what nobody without an account gets. */
function checkMore(agent: Visited, add: Add): void {
  const file = filePath('agents', agent.id)
  const refuse = (path: ProblemPath, what: string, why: string, fix: string) =>
    add({ code: 'PUBLIC_HAS_MORE', file, path, message: `The agent "${agent.id}" is made for people without an account, and ${what}. ${why}`, fix })
  const without = (field: string) => `Take "${field}" out ${HERE}, or make a second agent for people of the company that has it.`
  if (agent.team) refuse(['team'], 'it asks other agents', 'Their tools are not named for visitors.', without('team'))
  if (agent.memory) refuse(['memory'], 'it remembers something from one talk for the next', 'What one visitor says would reach the others.', without('memory'))
  if (agent.calculate) refuse(['calculate'], 'it calculates with code', 'Everybody on the internet could let a computer of the company work.', without('calculate'))
  if (agent.workbench) refuse(['workbench'], 'it has a computer of its own', 'Everybody on the internet could let it work.', without('workbench'))
  if (agent.write_files) refuse(['write_files'], 'it writes files', 'The window shows words and no files.', without('write_files'))
  if (agent.open_to) refuse(['open_to'], 'agents of other packages may ask it', 'They cannot prove who somebody is.', without('open_to'))
  if (agent.chat.sheets) refuse(['chat', 'sheets'], 'it puts something beside the chat', 'The window shows words only.', without('sheets'))
  if (agent.chat.knows) refuse(['chat', 'knows'], 'the model hears who writes', 'Nobody knows the name or the address of a visitor.', `Take "knows" out ${HERE}.`)
  if (agent.sources && holdsAnswer(agent.sources) && (agent.sources.below ?? USUAL_BELOW) === 'person') {
    refuse(['sources', ...(agent.sources.below === undefined ? [] : ['below'])], agent.sources.every_sentence ? 'a person looks at an answer with too few sources' : agent.sources.what_was_done ? 'a person looks at an answer that says something was done' : 'a person looks at an answer that leaves something out', 'A visitor would wait for them in front of the window.',
      `Write ${BELOW.filter((one) => one !== 'person').map((one) => `below: ${one}`).join(' or ')} ${HERE}.`)
  }
}

/** The list for visitors and the list of the agent name the same tools. */
function checkNamed(agent: Visited, add: Add): void {
  const file = filePath('agents', agent.id)
  const named = agent.chat.public.tools.map(({ use }) => use)
  agent.tools.forEach((ref, index) => {
    if (named.includes(ref)) return
    const isAction = toolOf(ref).kind === 'action'
    add({
      code: 'PUBLIC_TOOL', file, path: ['tools', index],
      message: `The agent "${agent.id}" is made for people without an account, and ${isAction ? `"${ref}" changes something. No visitor may do that by talking.` : `"tools" of "public" does not say that they may have "${ref}".`}`,
      fix: isAction
        ? `Take it out ${HERE}. What a visitor wants to have changed, a workflow does with its rules, limits and approvals: name it in "hand_over" of "public".`
        : `Write { use: ${ref} } into "tools" of "public" when everybody on the internet may see what it gives, or take it out ${HERE}.`,
    })
  })
  agent.chat.public.tools.forEach(({ use }, index) => {
    if (agent.tools.includes(use)) return
    add({
      code: 'PUBLIC_TOOL', file, path: [...AT, 'tools', index, 'use'],
      message: `"${use}" is named for people without an account, and the agent "${agent.id}" does not have this tool.`,
      fix: `Add "${use}" to "tools" of the agent, or take it out ${HERE}.`,
    })
  })
}

function checkTools(known: Known, agent: Visited, add: Add): void {
  const file = filePath('agents', agent.id)
  agent.chat.public.tools.forEach(({ use, proof }, index) => {
    const path = [...AT, 'tools', index]
    const { kind, id } = toolOf(use)
    const refuse = (why: string, fix: string) => add({ code: 'PUBLIC_TOOL', file, path: [...path, 'use'], message: `"${use}" is named for people without an account, and ${why}`, fix })
    if (kind === 'rule') {
      const rule = known.rule(id)
      if (rule?.decided_by !== undefined) refuse('a person decides this rule. A visitor would wait for them in front of the window.', `Take it out ${HERE}, and let a workflow ask that person: name it in "hand_over" of "public".`)
      if (proof) add({ code: 'PUBLIC_PROOF', file, path: [...path, 'proof'], message: `"${use}" is a rule: it knows nobody, so there is nothing to prove.`, fix: `Take "proof" out ${HERE}.` })
      return
    }
    const read = known.read(id)
    if (!read) return
    if ('question' in read.call) return refuse('it answers free questions about tables. Nobody could say before what somebody finds out with them.', `Take it out ${HERE}, or make a read with a fixed question for it.`)
    if ('search' in read.call && read.call.things !== undefined) return refuse('it says which customers and orders its documents name. That is not for everybody on the internet.', `Take it out ${HERE}, or make a read without "things" for it.`)
    if ('browse' in read.call) return refuse('it works in a browser. Everybody on the internet could let it work.', `Take it out ${HERE}, or read one page with "page".`)
    if (known.connection(read.connection)?.access === 'person') return refuse(`"${read.connection}" is used with the access of a person. A visitor has none.`, `Take it out ${HERE}, or write "access: itself" for "${read.connection}" in ${filePath('connections')}.`)
    if (toolNeedsPerson(known.pkg, { kind: 'read', id })) return refuse('it tells its system who the person is. Nobody knows a visitor.', `Take it out ${HERE}, or make a read that names nobody.`)
    if (proof) return checkProof(use, read, proof, { file, path: [...path, 'proof'] }, agent, add)
    const found = personalIn(known.pkg, read)
    if (found === null) return
    const [what, of] = [listed(found.fields, 5), filePath('reads', id)]
    const repair = `Say how somebody proves that it is theirs ${HERE}: { use: ${use}, proof: { email: ${found.address ?? 'email'} } }, or proof: { number: customerNumber, asks: { en: Your customer number } }`
    if (found.sure === 'nobody_knows') {
      add({
        code: 'PUBLIC_WITHOUT_PROOF', file, path,
        message: `Everybody on the internet could see what "${use}" gives, and ${of} does not say which object that is. So nobody knows whether it says something about a person.`,
        fix: `${repair}. Or write "object" into ${of}, when it gives nothing about people.`,
      })
    } else if (found.sure === 'marked') {
      add({
        code: 'PUBLIC_WITHOUT_PROOF', file, path,
        message: `Everybody on the internet could see what "${use}" gives, and ${what} says something about a person.`,
        fix: `${repair}. Or take ${what} out of "output" in ${of}.`,
      })
    } else {
      add({
        code: 'PUBLIC_MAYBE_PERSONAL', file, path,
        message: `Everybody on the internet can see what "${use}" gives, and ${what} ${found.fields.length === 1 ? 'sounds' : 'sound'} like something about a person.`,
        fix: `${repair}. When it is about no person, give the field another name, such as "shopPhone".`,
      })
    }
  })
}

function checkProof(use: string, read: Pick<Read, 'input' | 'output'>, proof: NonNullable<PublicAgent['tools'][number]['proof']>, at: { file: string; path: ProblemPath }, { chat }: Visited, add: Add): void {
  const way = proof.email === undefined ? 'number' : 'email'
  const field = (proof.email ?? proof.number)!
  const wrong = (message: string, fix: string) => add({ code: 'PUBLIC_PROOF', file: at.file, path: [...at.path, way], message, fix })
  const { output } = read
  const { id } = toolOf(use)
  const of = filePath('reads', id)
  if (output.type !== 'object') return wrong(`"${use}" gives a list, and what is in it can belong to several people. Nobody could prove that all of it is theirs.`, `Make a read that gives one thing with the ${way === 'email' ? 'address' : 'number'} of its person, and name that one.`)
  const found = atPath(output, field)
  if (!found) return wrong(`"${use}" gives no field "${field}", so nobody could compare what a person has proven.`, `Write the name of a field of "output" in ${of}, or add "${field}" there.`)
  if (found.schema.type !== 'string' && !(way === 'number' && found.schema.type === 'integer')) return wrong(`"${field}" of "${use}" is no ${way === 'email' ? 'address' : 'number that somebody can type in'}.`, `Name a field of "output" in ${of} that holds ${way === 'email' ? 'the address of the person' : 'a text or a whole number'}.`)
  if (!found.isAlways) wrong(`"${field}" of "${use}" can be missing. Then nobody could ever see this result.`, `Write "${field.split('.').at(-1)!}" into "required" in ${of}.`)
  if (way === 'number' && isSaidBefore(read, field)) wrong(`Whoever asks "${use}" says "${field}" already, because it is in its "input". So it proves nothing: a stranger who knows that number would see everything.`, `Name another field of "output" in ${of} that only the person knows, such as "customerNumber", or write proof: { email: … }.`)
  const missing = PUBLIC_LANGUAGES.filter((language) => chat.public.texts[language] !== undefined && proof.asks !== undefined && proof.asks[language] === undefined)
  if (missing.length > 0) {
    add({
      code: 'PUBLIC_WORDS_MISSING', file: at.file, path: [...at.path, 'asks'],
      message: `The window speaks ${listed(PUBLIC_LANGUAGES.filter((language) => chat.public.texts[language] !== undefined))}, and "asks" has no words for ${listed(missing)}.`,
      fix: `Add ${listed(missing)} ${HERE}.`,
    })
  }
}

/** One language has questions to begin with and another way to the company, and the other one does not: somebody forgot them. */
function checkWords(agent: Visited, add: Add): void {
  const { texts } = agent.chat.public
  const there = PUBLIC_LANGUAGES.filter((language) => texts[language] !== undefined)
  for (const field of ['questions', 'closed', 'other_way'] as const) {
    const [has, missing] = [there.filter((language) => texts[language]![field] !== undefined), there.filter((language) => texts[language]![field] === undefined)]
    if (has.length === 0 || missing.length === 0) continue
    add({
      code: 'PUBLIC_WORDS_MISSING', file: filePath('agents', agent.id), path: [...AT, 'texts', missing[0]!],
      message: `The window has "${field}" in ${listed(has)}, and not in ${listed(missing)}.`,
      fix: `Write "${field}" for ${listed(missing)} ${HERE}, or take it out of ${listed(has)}.`,
    })
  }
}

function checkHandOver(known: Known, agent: Visited, add: Add): void {
  const over = agent.chat.public.hand_over
  if (!over) return
  const file = filePath('agents', agent.id)
  const wrong = (field: string, message: string, fix: string) => add({ code: 'PUBLIC_HAND_OVER', file, path: [...AT, 'hand_over', field], message, fix })
  const workflow = known.workflow(over.workflow)
  if (!workflow) {
    if (known.is('workflows', over.workflow) === 'absent') wrong('workflow', `There is no workflow "${over.workflow}", so nobody would hear of somebody who wants a person.`, `Write the name of a file in workflows/ ${HERE}, or make ${filePath('workflows', over.workflow)}.`)
    return
  }
  const of = filePath('workflows', workflow.id)
  const { properties, required = [] } = workflow.input
  const given = [over.contact, over.message, ...(over.talk === undefined ? [] : [over.talk])]
  for (const [field, name] of Object.entries({ contact: over.contact, message: over.message, talk: over.talk })) {
    if (name === undefined) continue
    const schema = Object.hasOwn(properties, name) ? properties[name] : undefined
    if (!schema) wrong(field, `The input of the workflow "${workflow.id}" has no field "${name}".`, `Write the name of a field of "input" in ${of}, or add "${name}: { type: string }" there.`)
    else if (schema.type !== 'string' || schema.enum !== undefined || schema.format !== undefined) wrong(field, `The field "${name}" of the workflow "${workflow.id}" takes no free text, and a person writes one there.`, `Name a field of "input" in ${of} that is { type: string }.`)
  }
  const missing = required.filter((name) => !given.includes(name))
  if (missing.length > 0) wrong('workflow', `The workflow "${workflow.id}" needs ${listed(missing, 5)} too, and the window asks only for a message and a way to answer. Its case would never begin.`, `Take ${listed(missing, 5)} out of "required" in ${of}, or make a workflow of its own for the visitors.`)
  if (over.talk !== undefined && Object.hasOwn(properties, over.talk)) checkTalkIsShown(known, workflow, over.talk, add)
  if (!workflow.triggers.some(({ kind }) => kind === 'manual')) wrong('workflow', `The workflow "${workflow.id}" does not start with a button, and the window starts it in this way. Its case would never begin.`, `Add "- { id: by-hand, kind: manual }" to "triggers" in ${of}.`)
}

/** The window says that what was said goes along. A person who is asked reads the words of their step and nothing else. */
function checkTalkIsShown(known: Known, workflow: Workflow, talk: string, add: Add): void {
  const steps = known.stepsOf(workflow)
  const asked = steps.find(({ step }) => step.kind === 'ask')
  if (!asked || steps.some(({ step }) => takesInput(step, talk))) return
  add({
    code: 'PUBLIC_TALK_NOT_SHOWN', file: filePath('workflows', workflow.id), path: [...asked.path, 'question'],
    message: `The window tells the visitor that what was said goes along, and no step of "${workflow.id}" uses \${input.${talk}}. Whoever answers does not see it, so the visitor has to tell everything once more.`,
    fix: `Write \${input.${talk}} into the question ${HERE}, and "${talk}" into "required" of the input.`,
  })
}

/** Whether a text of the step takes this field of the input, or the whole input. */
function takesInput(value: unknown, field: string): boolean {
  if (typeof value === 'string') return [...value.matchAll(/(?<![\w.])input\b(?:\.(\w+))?/g)].some(([, name]) => name === undefined || name === field)
  return typeof value === 'object' && value !== null && Object.values(value).some((one) => takesInput(one, field))
}

/** In a package for visitors, their role decides nothing and starts nothing by itself. */
function checkDeciders(known: Known, agent: Visited, add: Add): void {
  const look = (file: string, value: unknown, path: ProblemPath): void => {
    if (value === VISITOR_ROLE) {
      add({
        code: 'VISITOR_DECIDES', file, path,
        message: `"${VISITOR_ROLE}" stands here, and since the agent "${agent.id}" is made for people without an account, that is everybody on the internet. They only talk with it: they start, decide and approve nothing.`,
        fix: `Write the role of people of the company ${HERE}, such as "role:service".`,
      })
    } else if (typeof value === 'object' && value !== null) for (const [name, one] of Object.entries(value)) look(file, one, [...path, Array.isArray(value) ? Number(name) : name])
  }
  for (const part of ['workflows', 'actions', 'rules'] as const) for (const one of Object.values(known.pkg[part])) look(filePath(part, one.id), one, [])
}

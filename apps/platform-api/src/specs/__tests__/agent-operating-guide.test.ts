/**
 * CAG-3's harness: the built-in skill **Agent operating guide** as an Ask the agent turn runs it, played step by step
 * with the platform's own prompt, tool schemas and checks (no model, no database).
 *
 * - The prompt of a question asked on the skill's page carries the skill whole, inside its data tag, with the tools the
 *   skill names; without the cards, the proposal tools or knowledge, the prompt says so and the skill says what to do.
 *   With AGT-3.1, the instructions list it among the project's skills, and a question that chooses it carries it whole
 *   in its `<skill>` section, unescaped.
 * - Its two interview cards, as the skill writes them, pass `ask_questions`' schema and GRN-2's `questionsCardOf`; the
 *   person's answers pass `checkedAnswers` and come back to the agent as `renderAgentChatAnswers` writes them.
 * - The guide written from those answers passes `propose_document`'s schema and the note name check, holds the eight
 *   sections in order with each answer under its own, and fits the proposal's 20,000 characters.
 * - The coding agent's side: `nexgile-work-item`'s search and read calls pass their schemas.
 *
 * The note made, indexed, found and read by name over the real MCP server is test/agent-operating-guide.integration.ts;
 * what a real model writes is scored by the rubric (packages/spec-model/src/skills/rubrics/).
 */
import { describe, expect, test } from 'bun:test'
import { AGENT_CHAT_LIMITS, knowledgeNameProblem, type AgentChatAnswers, type AgentChatQuestion } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import {
  AGENT_CHAT_PROMPT_DOCUMENT_CHARS,
  AGENT_CHAT_PROMPT_SKILL_CHARS,
  AGENT_CHAT_PROMPT_SKILL_DESCRIPTION_CHARS,
  AGENT_CHAT_QUESTIONS_INSTRUCTIONS,
  agentChatSkillLines,
  buildAgentChatInstructions,
  renderAgentChatAnswers,
  type AgentChatPromptInput,
} from '@nexgile/shared/specs/agent-chat-prompt'
import {
  AGENT_OPERATING_GUIDE_NOTE,
  AGENT_OPERATING_GUIDE_SECTIONS,
  agentOperatingGuideSkill,
  filledGuide,
  guideQuestionCardsOf,
  guideSectionBody,
  guideSectionsOf,
  guideTemplateOf,
  type GuideQuestionCard,
} from '@nexgile/spec-model/skills/agent-operating-guide'
import { skillInstructionsOf } from '@nexgile/spec-model/skills'
import { checkedAnswers, questionsCardOf } from '../agent-chat/questions.ts'

const skill = agentOperatingGuideSkill()
const SKILL_DOC_ID = '0193e000-0000-7000-8000-00000000c0a3'
const MESSAGE_ID = '0193e000-0000-7000-8000-0000000000a1'

/** A question asked on the project's copy of the skill (its page puts the document in the drawer's chip). */
function promptOn(over: Partial<AgentChatPromptInput> = {}): string {
  return buildAgentChatInstructions({
    project: { name: 'Nexgile', key: 'NEX', orgId: '0193e000-0000-7000-8000-0000000000aa', orgSlug: 'acme-dev', projectId: '0193e000-0000-7000-8000-0000000000bb' },
    context: { kind: 'document', document: { id: SKILL_DOC_ID, kind: 'skill', title: AGENT_OPERATING_GUIDE_NOTE, markdown: skill.markdown } },
    documents: [],
    repositories: [],
    toolsAvailable: true,
    knowledgeAvailable: true,
    writesAvailable: true,
    questionsAvailable: true,
    ...over,
  })
}

/** `ask_questions`' input for a card of the skill, as the agent calls it. */
const askInput = (card: GuideQuestionCard) => ({ questions: card.questions })

/** The card the platform stores for it (GRN-2). */
function storedCard(card: GuideQuestionCard): AgentChatQuestion[] {
  const input = SPECS_MCP_TOOLS.ask_questions.input.parse(askInput(card))
  const out = questionsCardOf(input)
  if ('problem' in out) throw new Error(out.problem)
  return out.card
}

describe('the prompt of a question on the skill', () => {
  test('carries the skill whole in its data tag, with the knowledge tools, the proposal of a note and the Questions card', () => {
    const prompt = promptOn()
    expect(skill.markdown.length).toBeLessThan(AGENT_CHAT_PROMPT_DOCUMENT_CHARS)
    expect(prompt).toContain(`<untrusted_document id="${SKILL_DOC_ID}" kind="skill" title="${AGENT_OPERATING_GUIDE_NOTE}">`)
    // whole: its last section is there, not cut
    expect(prompt).toContain('## 4. Tell the person what happens next')
    expect(prompt).not.toContain('[… the rest of this document is not included]')
    expect(prompt).toContain('search_knowledge and read_knowledge_file for knowledge files')
    expect(prompt).toContain('- propose_document: a new spec (feature or bugfix), product, steering, system design or feature document (a feature under its parent feature), or knowledge note')
    for (const line of AGENT_CHAT_QUESTIONS_INSTRUCTIONS) expect(prompt).toContain(line)
    // the template's fence inside the data stays as it is (only an <untrusted_ tag in the text would be escaped)
    expect(prompt).toContain('```markdown\n# Agent operating guide\n')
  })

  test("without the cards, the proposal tools or knowledge, the prompt leaves them out, and the skill says what to do instead", () => {
    const noCards = promptOn({ questionsAvailable: false })
    expect(noCards).not.toContain(AGENT_CHAT_QUESTIONS_INSTRUCTIONS[0]!)
    expect(skill.markdown).toContain('When you have no `ask_questions` tool')
    const noWrites = promptOn({ writesAvailable: false })
    expect(noWrites).not.toContain('- propose_document:')
    expect(noWrites).toContain('You cannot change anything')
    expect(skill.markdown).toContain('When you have no `propose_document` tool, or it answers `forbidden`')
    const noKnowledge = promptOn({ knowledgeAvailable: false })
    expect(noKnowledge).not.toContain('search_knowledge and read_knowledge_file for knowledge files')
  })

  test("AGT-3.1: the instructions list it among the project's skills, so the agent loads it with read_skill when the team asks to set up its guide", () => {
    const listed = { id: SKILL_DOC_ID, name: skill.name, title: AGENT_OPERATING_GUIDE_NOTE, description: skill.description, category: skill.category }
    const prompt = promptOn({ context: null, skills: [listed] })
    expect(prompt).toContain('- list_skills and read_skill: the project\'s skills (below).')
    expect(prompt).toContain(`- \`agent-operating-guide\` (Agent operating guide, knowledge): ${skill.description}`)
    // its description is one line and well under the list's cut, so it reaches the agent whole
    expect(skill.description.length).toBeLessThan(AGENT_CHAT_PROMPT_SKILL_DESCRIPTION_CHARS)
    expect(skill.description).not.toContain('\n')
  })

  test('AGT-3.1: a question that chooses it carries its instructions whole in the <skill> section, as instructions, not data', () => {
    // what turns.ts puts there (`promptChosenSkill`): the skill's text without its front matter
    const instructions = skillInstructionsOf(skill.markdown)
    expect(instructions.length).toBeLessThan(AGENT_CHAT_PROMPT_SKILL_CHARS)
    const section = agentChatSkillLines({ id: SKILL_DOC_ID, name: skill.name, title: AGENT_OPERATING_GUIDE_NOTE, instructions }, { toolsAvailable: true }).join('\n')
    expect(section).toContain('The person chose the skill "Agent operating guide" (`agent-operating-guide`) for this question: follow its instructions below')
    expect(section).toContain('<skill name="agent-operating-guide" title="Agent operating guide">')
    expect(section).not.toContain('[… the rest of the skill is not included')
    // nothing in it is escaped: the cards and the template reach the agent as the skill has them
    const inside = section.slice(section.indexOf('>\n', section.indexOf('<skill ')) + 2, section.lastIndexOf('\n</skill>'))
    expect(inside).toBe(instructions.trim())
    expect(guideQuestionCardsOf(inside)).toEqual(guideQuestionCardsOf(skill.markdown))
    expect(guideTemplateOf(inside)).toBe(guideTemplateOf(skill.markdown))
  })
})

describe('the interview', () => {
  const cards = guideQuestionCardsOf(skill.markdown)

  test('each card passes ask_questions and becomes a Questions card: 7 and 8 questions, the recommended option marked, the box offered', () => {
    expect(cards).toHaveLength(2)
    const [first, second] = cards.map(storedCard)
    expect(first!.map((q) => q.id)).toEqual(['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7'])
    expect(second!.map((q) => q.id)).toEqual(['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8'])
    expect(first!.map((q) => q.kind)).toEqual(['text', 'choice', 'choice', 'choice', 'text', 'choice', 'text'])
    expect(second!.map((q) => q.kind)).toEqual(['text', 'text', 'text', 'choice', 'text', 'text', 'text', 'text'])
    for (const q of [...first!, ...second!]) if (q.kind === 'choice') expect([q.recommended, q.other]).toEqual(['a', true])
    expect(first![3]).toMatchObject({ options: [{ id: 'a', label: 'never, always through a pull request' }, { id: 'b', label: 'only for documentation' }, { id: 'c', label: 'yes' }] })
  })

  test('a card of 9 questions, an empty option or a repeated one is refused, so the skill keeps to 8 a card', () => {
    const nine = { questions: [...cards[0]!.questions, ...cards[1]!.questions].slice(0, AGENT_CHAT_LIMITS.questionsPerCard + 1) }
    expect(SPECS_MCP_TOOLS.ask_questions.input.safeParse(nine).success).toBe(false)
    const repeated = { questions: [{ question: 'Branches?', options: ['main', 'Main'], other: true }] }
    expect(questionsCardOf(SPECS_MCP_TOOLS.ask_questions.input.parse(repeated))).toEqual({ problem: 'questions[0].options[1] repeats another option of the question ("Main").' })
  })

  test("the person's answers are checked against the card and reach the agent as their next message, a skipped question as Not answered", () => {
    const card = storedCard(cards[0]!)
    const given: AgentChatAnswers = {
      messageId: MESSAGE_ID,
      skipped: false,
      answers: [
        { questionId: 'q1', text: 'main' },
        { questionId: 'q2', optionId: 'a' },
        { questionId: 'q3', optionId: 'b' },
        { questionId: 'q4', optionId: 'a' },
        { questionId: 'q5', text: 'bun test, bun run typecheck and bun run lint' },
        { questionId: 'q6', text: 'A test for each criterion, and an e2e test for each new page' },
      ],
      note: 'Ask Priya about migrations.',
    }
    const answers = checkedAnswers(card, given)
    const message = renderAgentChatAnswers(card, answers)
    expect(message).toContain('1. Which branch do changes start from and merge into?')
    expect(message).toContain("   Answer: the work item's key and a few words of its title, such as `spd-12-export-button` (your recommendation)")
    expect(message).toContain('   Answer: Conventional Commits, such as `feat: add the export button`')
    expect(message).toContain('   Answer (none of the options): A test for each criterion, and an e2e test for each new page')
    expect(message).toContain('7. Is there anything an agent must never change without asking first?')
    const lines = message.split('\n')
    expect(lines[lines.findIndex((l) => l.startsWith('7. ')) + 1]).toBe('   Not answered.')
    expect(message).toContain('My note:\nAsk Priya about migrations.')
    // an option the card does not have, or text on a question without the box, is refused
    expect(() => checkedAnswers(card, { ...given, answers: [{ questionId: 'q2', optionId: 'f' }] })).toThrow()
    expect(() => checkedAnswers(card, { ...given, answers: [{ questionId: 'q9', text: 'x' }] })).toThrow()
  })
})

describe('the guide proposed from the answers', () => {
  const template = guideTemplateOf(skill.markdown)!
  /** What the agent writes from the two cards' answers above (each answer under the section it belongs to). */
  const answers = {
    'Branches and commits': ['Branch from `main`, named after the work item\'s key and title, such as `spd-12-export-button`.', 'Commit messages follow Conventional Commits, such as `feat: add the export button`.', 'Never push to `main`: always open a pull request.'],
    'Tests and checks': ['`bun test`, `bun run typecheck` and `bun run lint` pass before a pull request is opened.', 'A test for each acceptance criterion, and an e2e test for each new page.'],
    Review: ['One approval from a member of the platform team.'],
    Release: ['Agents never release.'],
    'Credentials and test accounts': ['Test accounts are in the team vault, entry "Staging test people"; never in the repository.'],
    'Always and never': [],
    'Who to ask': ['Priya, on the work item, about migrations.'],
    'Not decided yet': ['Is there anything an agent must never change without asking first?'],
  } as const
  const guide = filledGuide(template, answers)
  const proposal = { type: 'note', title: AGENT_OPERATING_GUIDE_NOTE, summary: "The team's rules for coding agents, from their answers", markdown: guide }

  test('passes propose_document and the note name check: a note named exactly Agent operating guide', () => {
    expect(SPECS_MCP_TOOLS.propose_document.input.parse(proposal)).toMatchObject({ type: 'note', title: AGENT_OPERATING_GUIDE_NOTE })
    expect(knowledgeNameProblem(AGENT_OPERATING_GUIDE_NOTE)).toBeNull()
  })

  test('holds the eight sections in order, each answer under its own, an empty section saying so', () => {
    expect(guideSectionsOf(guide)).toEqual([...AGENT_OPERATING_GUIDE_SECTIONS])
    for (const section of AGENT_OPERATING_GUIDE_SECTIONS) {
      const body = guideSectionBody(guide, section)!
      const given: readonly string[] = answers[section]
      if (given.length === 0) expect(body).toBe('Nothing agreed yet.')
      for (const a of given) expect(body).toContain(`- ${a}`)
    }
    // an answer is only under its own section
    expect(guideSectionBody(guide, 'Review')).not.toContain('Agents never release')
    expect(guide.split('\n')[0]).toBe('# Agent operating guide')
  })

  test('fits the proposal: two cards at the message limit fit; answers past 20,000 characters are refused, so the skill tells the agent to keep the rules only', () => {
    expect(guide.length).toBeLessThan(AGENT_CHAT_LIMITS.documentMarkdownChars)
    expect(template.length + 2 * AGENT_CHAT_LIMITS.messageChars).toBeLessThan(AGENT_CHAT_LIMITS.documentMarkdownChars)
    const long = filledGuide(template, Object.fromEntries(AGENT_OPERATING_GUIDE_SECTIONS.map((s) => [s, ['x'.repeat(AGENT_CHAT_LIMITS.answerChars), 'y'.repeat(AGENT_CHAT_LIMITS.answerChars)]])))
    expect(SPECS_MCP_TOOLS.propose_document.input.safeParse({ ...proposal, markdown: long }).success).toBe(false)
    expect(skill.markdown).toContain('at most 20,000 characters (`propose_document` refuses more)')
  })

  test('a title other than the exact name is a different note; one with a slash is refused', () => {
    expect(knowledgeNameProblem('Agent/operating guide')).not.toBeNull()
    expect(SPECS_MCP_TOOLS.propose_document.input.parse({ ...proposal, title: '  Agent operating guide  ' }).title).toBe(AGENT_OPERATING_GUIDE_NOTE)
  })
})

describe("the coding agent's calls", () => {
  test("nexgile-work-item's search and read of the guide pass their schemas, with the item's project key", () => {
    const itemKey = 'SPD-12'
    const project = itemKey.split('-')[0]!
    expect(SPECS_MCP_TOOLS.search_knowledge.input.parse({ project, query: `"${AGENT_OPERATING_GUIDE_NOTE}"` })).toEqual({ project: 'SPD', query: '"Agent operating guide"' })
    expect(SPECS_MCP_TOOLS.read_knowledge_file.input.safeParse({ fileId: SKILL_DOC_ID }).success).toBe(true)
    expect(SPECS_MCP_TOOLS.read_knowledge_file.input.safeParse({ fileId: SKILL_DOC_ID, cursor: '50000' }).success).toBe(true)
  })
})

/**
 * CAG-3: the **Agent operating guide**, the team's rules for coding agents (branches and commits, checks, review,
 * release), kept as one knowledge note of a fixed name.
 *
 * - The built-in skill `builtin/agent-operating-guide` (`builtin/agent-operating-guide.md`, SSK-3's catalogue) has the
 *   Specs agent interview the team with GRN-2's questions cards and propose the note (`propose_document`, type `note`)
 *   with the sections below, in this order.
 * - CAG-2's `nexgile-work-item` skill (`coding-agent/nexgile-work-item/SKILL.md`) finds the note by its name with
 *   `search_knowledge`, reads it with `read_knowledge_file` before it plans, and quotes the rules that apply under
 *   **Team rules** in its `plan.md`.
 *
 * Both skills are text for a model, so this module holds what they must agree on, and
 * `src/__tests__/agent-operating-guide.test.ts` checks that both texts say it. The readers below (the skill's question
 * cards, its guide template, a guide's sections) serve those checks, platform-api's harness test and the rubric
 * (`skills/rubrics/agent-operating-guide.rubric.md`); nothing in the product runs them.
 */
import { builtinSkillOf, type BuiltinSkill } from './builtin.ts';

/** The built-in skill's source (`spec_documents.skill_source` of a project's copy). */
export const AGENT_OPERATING_GUIDE_SOURCE = 'builtin/agent-operating-guide';

/** The knowledge note's name: what the skill proposes and what coding agents search for. */
export const AGENT_OPERATING_GUIDE_NOTE = 'Agent operating guide';

/** The note's level-2 headings, in order. */
export const AGENT_OPERATING_GUIDE_SECTIONS = [
  'Branches and commits',
  'Tests and checks',
  'Review',
  'Release',
  'Credentials and test accounts',
  'Always and never',
  'Who to ask',
  'Not decided yet',
] as const;
export type AgentOperatingGuideSection = (typeof AGENT_OPERATING_GUIDE_SECTIONS)[number];

/** The heading of `plan.md` under which `nexgile-work-item` quotes the guide's rules. */
export const AGENT_OPERATING_GUIDE_PLAN_HEADING = 'Team rules';

/** The built-in skill. */
export function agentOperatingGuideSkill(): BuiltinSkill {
  const skill = builtinSkillOf(AGENT_OPERATING_GUIDE_SOURCE);
  if (!skill) throw new Error(`built-in skills: ${AGENT_OPERATING_GUIDE_SOURCE} is missing`);
  return skill;
}

/** Whether a knowledge file's name is the guide's (`Agent operating guide`, or with `.md`), as both skills match it. */
export function isAgentOperatingGuideName(name: string): boolean {
  return name === AGENT_OPERATING_GUIDE_NOTE || name === `${AGENT_OPERATING_GUIDE_NOTE}.md`;
}

/**
 * The level-2 headings of a guide's Markdown, in order, outside code fences: what a proposed or stored guide holds,
 * for the checks of the harness and the rubric.
 */
export function guideSectionsOf(markdown: string): string[] {
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of markdown.split('\n')) {
    const f = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (f) {
      if (fence === null) fence = f[0]!.repeat(f.length);
      else if (f.startsWith(fence)) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const h = /^## +(?! (?!$))(.*?(?!##|\s).|.)\s*(?:#+\s*)?$/.exec(line);
    if (h) out.push(h[1]!);
  }
  return out;
}

/** The guide template inside the skill: the fenced Markdown block that starts with `# Agent operating guide`. */
export function guideTemplateOf(skillMarkdown: string): string | null {
  const m = /```markdown\n(# Agent operating guide\n[\s\S]*?)\n```/.exec(skillMarkdown);
  return m ? m[1]! : null;
}

/** A section's text in a guide: what is under `## <section>` up to the next level-2 heading (outside fences), trimmed; null without it. */
export function guideSectionBody(markdown: string, section: string): string | null {
  const lines = markdown.split('\n');
  let fence: string | null = null;
  let start = -1;
  for (const [i, line] of lines.entries()) {
    const f = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (f) {
      if (fence === null) fence = f[0]!.repeat(f.length);
      else if (f.startsWith(fence)) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const h = /^## +(?! (?!$))(.*?(?!##|\s).|.)\s*(?:#+\s*)?$/.exec(line)?.[1];
    if (h === undefined) continue;
    if (start >= 0) return lines.slice(start, i).join('\n').trim();
    if (h === section) start = i + 1;
  }
  return start >= 0 ? lines.slice(start).join('\n').trim() : null;
}

/**
 * The guide as the skill tells the agent to write it from the template: each section's answers as bullets, a section
 * without one "Nothing agreed yet.", and **Not decided yet** "Nothing yet." when nothing is undecided.
 */
export function filledGuide(template: string, answers: Partial<Record<AgentOperatingGuideSection, readonly string[]>>): string {
  return template
    .split('\n')
    .flatMap((line) => {
      const h = /^## +(?! (?!$))(.*\S|.)\s*$/.exec(line)?.[1] as AgentOperatingGuideSection | undefined;
      if (h === undefined || !AGENT_OPERATING_GUIDE_SECTIONS.includes(h)) return [line];
      const given = answers[h] ?? [];
      const body = given.length > 0 ? given.map((a) => `- ${a}`) : [h === 'Not decided yet' ? 'Nothing yet.' : 'Nothing agreed yet.'];
      return [line, '', ...body];
    })
    .join('\n')
    .concat('\n');
}

/** A question of the skill's interview, as the agent passes it to `ask_questions`. */
export interface GuideQuestion {
  question: string;
  options?: string[];
  recommended?: number;
  other?: boolean;
}

/** A card of the skill's interview: its title and questions, in order. */
export interface GuideQuestionCard {
  title: string;
  questions: GuideQuestion[];
}

const CARD_HEADING = /^\*\*Card \d+: (.+)\*\*$/;
const NUMBERED = /^\d+\. (.+)$/;

/**
 * The skill's interview cards (`**Card <n>: <title>**` and its numbered questions) as `ask_questions` takes them: a
 * question's text up to " Options:", its options split at "; ", the one marked "(recommend it…)" as `recommended`
 * (the mark left out of its label), and `other: true` on every choice, as the skill tells the agent.
 */
export function guideQuestionCardsOf(skillMarkdown: string): GuideQuestionCard[] {
  const cards: GuideQuestionCard[] = [];
  let card: GuideQuestionCard | null = null;
  for (const raw of skillMarkdown.split('\n')) {
    const line = raw.trim();
    const title = CARD_HEADING.exec(line)?.[1];
    if (title !== undefined) {
      card = { title, questions: [] };
      cards.push(card);
      continue;
    }
    if (!card) continue;
    if (line === '') continue;
    const q = NUMBERED.exec(line)?.[1];
    if (q === undefined) {
      // the first line that is not a question ends the card
      card = null;
      continue;
    }
    card.questions.push(guideQuestionOf(q));
  }
  return cards;
}

function guideQuestionOf(text: string): GuideQuestion {
  const at = text.indexOf(' Options: ');
  if (at < 0) return { question: text };
  const question = text.slice(0, at).trim();
  const listed = text
    .slice(at + ' Options: '.length)
    .replace(/\.\s*$/, '')
    .split('; ');
  let recommended: number | undefined;
  const options = listed.map((o, i) => {
    const mark = /(?:(?<!\s)\s+)?\(recommend it[^)]*\)/.exec(o);
    if (!mark) return o.trim();
    recommended = i;
    return o.replace(mark[0], '').trim();
  });
  return { question, options, ...(recommended === undefined ? {} : { recommended }), other: true };
}

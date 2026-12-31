/**
 * DPH-4: what a drafting job's prompt says of requirements in full depth, beside the team's writing rules (`agent-jobs.ts` puts it in front of and
 * into the answer's form): that a long document is written in parts, what becomes of a question that nobody answers, and how each requirement
 * stands with the project's list of cases. What the answer holds of it is read in `agent-job-parts.ts`. Only while `specs.full_depth` is on.
 */

/** The heading by which the runner knows that an answer may come in parts (`writesInParts`). */
export const SPEC_AGENT_PARTS_HEADING = '## In parts';
/** The tag of the block that lists the requirements of the finished document. */
export const SPEC_AGENT_PLAN_LANGUAGE = 'plan';
/** Requirements that one part writes. */
export const SPEC_AGENT_REQUIREMENTS_AT_ONCE = 4;
/** Lines of a plan that are read. */
export const SPEC_AGENT_PLAN_MAX = 60;

/** The tag of the block with the questions that nobody answers. */
export const SPEC_AGENT_QUESTIONS_LANGUAGE = 'open-questions';
/** The questions that one Draft or Refine answer may ask. */
export const SPEC_AGENT_QUESTIONS_MAX = 40;
/** What a person can choose from. */
export const SPEC_AGENT_QUESTION_ANSWERS_MAX = 3;

/** The tag of the block that says how each requirement stands with the list of cases. */
export const SPEC_AGENT_CASES_LANGUAGE = 'cases';

/** `plan`: the document is written for the first time, so the agent lists its requirements before it writes one. */
export function partsSection({ plan }: { plan: boolean }): string[] {
  const n = SPEC_AGENT_REQUIREMENTS_AT_ONCE;
  return [
    SPEC_AGENT_PARTS_HEADING,
    '',
    'A long document is written in parts, so that none of it is cut in the middle.',
    ...(plan
      ? [
          `- **First the list.** Read your sources, and before the document add one fenced code block tagged \`${SPEC_AGENT_PLAN_LANGUAGE}\`: one line for each requirement that the finished document has, in their order, with its title alone, as its heading will say it.`,
          `- **Then ${n} at a time.** The document block holds everything that stands before the requirements, and the first ${n} of them, each one whole and taken through every case of the list. When your plan has more, close the block after the ${n}th: you are asked for the next ones until the plan is written.`,
        ]
      : []),
    '- When an answer was cut all the same, you are asked to go on at the heading where it was cut.',
    '- The blocks after the document speak of the requirements of the same answer.',
  ];
}

export interface OpenQuestionsSay {
  /** The answer has a block for the facts that it goes on with. */
  assumptions: boolean;
  /** The project has a list of cases. */
  cases: boolean;
  /** The questions that stand at the document already, as lines that may stand in a prompt. */
  asked: readonly string[];
}

export function openQuestionsSection({ assumptions, cases, asked }: OpenQuestionsSay): string[] {
  return [
    '## What nobody answers',
    '',
    'A case that no source answers is a question for a person, at its requirement. Never write it as a sentence that sounds like a fact, and never leave it out in silence.',
    `After the markdown block, add one fenced code block tagged \`${SPEC_AGENT_QUESTIONS_LANGUAGE}\` with one JSON object a line, at most ${SPEC_AGENT_QUESTIONS_MAX}:`,
    `{"requirement": "<the ID of the requirement in your document: 3, or REQ-PAY-003>", ${cases ? '"case": "<the id of the case that it is about, such as limits; left out when it is about none>", ' : ''}"question": "<one question that a person can answer with a press>", "why": "<what your sources say of it and what they do not, one sentence>", "answers": [{"title": "<a likely answer in a few words>", "criterion": "<the criterion that the document gets with it, whole>"}, {"title": "<another one>", "criterion": "<its criterion>"}], "recommended": <1, 2 or 3; left out when nothing speaks for one>}`,
    `Two or ${SPEC_AGENT_QUESTION_ANSWERS_MAX} answers, each of which a team would really choose. The document itself says nothing of the question.`,
    assumptions
      ? 'A value that the document cannot do without is no question but an assumption (the block for those): the criterion has it, and the assumption says that it is one.'
      : 'When the document cannot do without a value, write the criterion with the one that you would take, and say in "why" that it is assumed.',
    'Leave the block out when your sources answer everything.',
    ...(asked.length > 0
      ? [
          '',
          `${asked.length === 1 ? 'This question stands' : 'These questions stand'} at the document already, and nobody answered ${asked.length === 1 ? 'it' : 'them'} yet. Do not ask ${asked.length === 1 ? 'it' : 'them'} again, in other words either, and do not answer ${asked.length === 1 ? 'it' : 'them'} in the document unless a source does.${cases ? ` Leave the ${asked.length === 1 ? 'case that it is' : 'cases that they are'} about out of the block below.` : ''}`,
          '<untrusted_open_questions>',
          ...asked.map((question) => `- ${question}`),
          '</untrusted_open_questions>',
        ]
      : []),
  ];
}

export function casesSection(): string[] {
  return [
    '## How each requirement stands with the list of cases',
    '',
    `After the markdown block, add one fenced code block tagged \`${SPEC_AGENT_CASES_LANGUAGE}\` with one JSON object a line, one for each requirement that you wrote or changed:`,
    '{"requirement": "<its ID in your document>", "answered": {"<the id of a case, such as limits>": ["<the ID of each criterion that answers it, such as 3.4>"]}, "notNeeded": {"<the id of a case>": "<why it cannot come up here, one sentence>"}}',
    'Every case of the list is in one of the two, or is a question of the block above. Do not write a criterion only to have a case answered: one that cannot come up is not needed, and its reason says why.',
  ];
}

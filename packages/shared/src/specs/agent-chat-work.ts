/**
 * TIM-1: what the agent is told of an answer that may take its time: how it hands in a long page piece by piece, and, in every part after the first,
 * what is there already and what is still to be written (`apps/platform-api/src/specs/agent-chat/work.ts`).
 *
 * Pure, browser-safe.
 */

/** Characters of the answer so far that a new session is told: its end. */
export const AGENT_CHAT_WORK_TEXT_CHARS = 6_000;
/** Titles that are named of a page. */
const TITLES_NAMED = 60;

/** How to write what takes long, for a turn that may write. `minutes`: how long the whole answer may take. */
export function agentChatWorkLines({ minutes }: { minutes: number }): string[] {
  return [
    '## When you write a page, or change one',
    '',
    `You have time for it: up to about ${minutes} minutes for this answer. When a turn is over before you are done, the next one goes on where you stopped, by itself. So write all that was asked for, as deep as the project needs it. Do not make it shorter because it is much, do not stop to ask whether you should go on, and do not promise to write the rest later.`,
    '',
    '- First write your to-do list, with one line for each page or group of requirements that you will write.',
    '- Write a page with more than four requirements, or more than four parts, piece by piece. Call propose_document with its outline (the titles of all requirements or parts that you plan, in their order) and the first piece. Then call it again with the same type and title, `goesOn: true`, and only the next piece in markdown. A piece has two to four requirements, or one to three parts. All pieces are one page on one card, and what you handed in stays, whatever happens next.',
    '- Number the requirements through over all pieces. A piece with a requirement or part that is there already takes its place, so you can correct one.',
    '- In a page that exists, suggest one part after the other with suggest_spec_change, and give the outline with the first call.',
    '- Do not repeat in the answer what you handed in. When all of it is there, say in two or three sentences what you wrote, what is still open, and what the person should look at first.',
  ];
}

export interface AgentChatWorkPage {
  title: string;
  documentId: string | null;
  proposalId: string | null;
  unit: 'requirements' | 'parts';
  /** The titles that are there, and those that were planned and are not. */
  written: readonly string[];
  left: readonly string[];
}

export interface AgentChatWorkSoFar {
  part: number;
  /** Minutes left for the whole answer. */
  minutes: number;
  /** The turn before was cut off: by a server that went away, or because something did not answer. */
  cutOff: boolean;
  pages: readonly AgentChatWorkPage[];
  /** The lines of the to-do list that are not done. */
  open: readonly string[];
  /** What the answer says so far. */
  text: string;
}

const named = (titles: readonly string[]) => `${titles.slice(0, TITLES_NAMED).join('; ')}${titles.length > TITLES_NAMED ? `; and ${titles.length - TITLES_NAMED} more` : ''}`;

function pageLines(p: AgentChatWorkPage): string[] {
  const where = p.documentId ? `suggested in the document ${p.documentId}` : p.proposalId ? `on the card ${p.proposalId} of this answer` : 'on a card of this answer';
  return [
    `- "${p.title}" (${where}): ${p.written.length === 0 ? 'nothing of the outline is there yet' : `there are ${p.written.length} ${p.unit}: ${named(p.written)}`}.`,
    ...(p.left.length > 0 ? [`  Still to write: ${named(p.left)}.`] : []),
  ];
}

/** The same request goes on in a new turn: what is there and what is left. `continued`: the session holds what it did. */
export function agentChatWorkGoesOnLines(work: AgentChatWorkSoFar, continued: boolean): string[] {
  const text = continued ? '' : work.text.trim();
  return [
    `## The work goes on (part ${work.part})`,
    '',
    `This is not a new message of the person. ${work.cutOff ? 'Your last turn was cut off in the middle, and what it had not handed in is lost.' : 'The time of your last turn was over.'} Go on with the same request now, where it stopped. You have up to about ${Math.max(1, work.minutes)} more minutes.`,
    '',
    ...(work.pages.length > 0 ? ['What is written and kept:', '', ...work.pages.flatMap(pageLines), ''] : ['Nothing is handed in yet. Hand in the first piece soon: what is only thought or read is lost when a turn ends.', '']),
    ...(work.open.length > 0 ? ['What your to-do list still has:', '', ...work.open.map((l) => `- ${l}`), ''] : []),
    ...(text ? ['What the person reads in this answer so far:', '', ...(text.length > AGENT_CHAT_WORK_TEXT_CHARS ? `… ${text.slice(-AGENT_CHAT_WORK_TEXT_CHARS)}` : text).split('\n').map((l) => `> ${l}`), ''] : []),
    '- Do not write again what is there, and do not start from the beginning. Read again only what you need for the next piece.',
    '- Go on with the first title that is still to be written: propose_document with the same type and title, `goesOn: true`, and the next piece, or suggest_spec_change in the page that exists. The numbers go on.',
    '- Do not greet, and do not tell the person that the work goes on. When all of it is there, say in two or three sentences what you wrote, what is still open, and what they should look at first. When you said that already, answer with "Done." and nothing else.',
    '',
  ];
}

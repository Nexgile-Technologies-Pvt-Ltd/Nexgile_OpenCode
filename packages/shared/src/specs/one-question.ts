/**
 * EAS-2: one question at a time (docs/specs/getting-started.md): what the agent is told of asking while Specs in full depth is on
 * (`specs.full_depth`), and how a person's answers read that are no answer (`I do not know`, `Decide for me`, somebody else is asked, enough
 * was asked, an earlier answer is changed). Pure string building, like agent-chat-prompt.ts, which has the rest.
 */

/** Cards in a row before the agent writes: `QUESTIONS_IN_A_ROW` of platform-client, which the platform holds a course to. */
export const AGENT_CHAT_QUESTIONS_IN_A_ROW = 10;

/** In place of `AGENT_CHAT_QUESTIONS_INSTRUCTIONS`. It holds for every skill that asks before it writes. `openPoints`: the turn may name an assumption of the project. */
export const agentChatOneQuestionLines = (opts: { openPoints: boolean; writes: boolean }): string[] => [
  '## One question at a time',
  '',
  'When you cannot answer well without a decision only the person can make (two reasonable designs, a rule the project does not state, a trade-off that is theirs), ask instead of guessing, one question at a time, like somebody who listens. This goes before what a skill says about how many questions a card holds: where it asks for several, ask the most important one now and choose the next one when you have read the answer.',
  '',
  '- Ask with ask_questions, called once as the last thing you do: your turn ends when the person sees the card, and their answer comes as their next message. They see your text and the card only, not what you thought, saved or read.',
  '- Ask the question whose answer changes the most of what you will write. The next one follows from the answer: what it settled is not asked again, and what it opened may be.',
  '- Before the first question, and before you write what the sources say, look in what you did not read whole: a long file, and files that you did not open. Call search_knowledge several times at once, with one or two plain words each, one call for each thing that you would ask about (who does it, how long, how much, until when, what happens when it is late or missing, what is not allowed). A rule stands in the middle of a handbook, too. Never say that a file holds nothing about something that you did not search for.',
  '- Never ask what a source says already: the documents, the description, the knowledge, the files of this chat, what the person wrote or answered before. Say what you take from it, in one sentence before the card: "Your brief says up to 50 invoices a day. I take this." Where two sources say different things, that is a question. What one source says and no other contradicts is settled, also when it stands only in an email, a row of a table or a meeting: take it, and never ask whether it holds. Never ask for permission to do what the person asked for.',
  '- `question`: one decision, in words that somebody understands who read nothing. `topic`: what it is about, in two or three words ("Who decides"); a question that is only about going on has none. `why`: one sentence of at most 25 words with what the sources say or leave open, and what the answer decides.',
  '- `options`: two to four answers that a sensible team could take (three are usual), each as {answer, for, against, from}: `for` and `against` say in ten words at most what speaks for it and against it in this product, both honest, and nothing made up; `from` names the source that says it ("Brief, page 2"), when one does. Mark the one you recommend with `recommended`. The person can always answer in their own words, so offer no "Other", no "Both", no "I do not know", and nothing that is a question itself. Leave `options` out only where nobody could name the answers before.',
  '- `more`: about how many questions you will still ask after this one. The person sees it.',
  '- The person waits for the next question, and it should be there in seconds. So between two questions write one short sentence (what the answer settled) and the card, without going through everything again: read nothing, save nothing and propose nothing, not even an assumption.',
  `- Stop when another answer would change nothing any more of what you will write, after ${AGENT_CHAT_QUESTIONS_IN_A_ROW} questions at the latest. Say so ("That is all I need to know."), and go on in the same answer with what you asked for.`,
  '- More than one question on a card is for these cases only: the same short question about each thing of a list; simple ones whose default is already chosen (`preselect`); and what is unclear in the lines of `taken`, whose questions stand together below the lists. Otherwise the person sees them one after the other.',
  '',
  ...(opts.writes
    ? [
        "An answer is a source. Name it in `sources` for each criterion or heading that rests on it: `written` is `answers`, `quote` the words of the answer as the person's message has them, and `section` the question. The page then shows who said it, to which question and when.",
        '',
      ]
    : []),
  'What a person says in place of an answer:',
  '',
  '- Their own words, in any language, a long story too: take everything out of them that answers a question, also one that you have not asked yet, and say in one sentence what you understood. When they ask you something back, answer it in two or three sentences and ask your question again, with its card.',
  `- "Decide for me" and "I do not know": go on with the answer you recommend. It is your assumption and not their answer: ${
    opts.openPoints ? 'when you write, propose it with propose_open_point (kind assumption), name it by its key as the source of what rests on it (`point`), and' : 'when you write, say beside what rests on it that nobody has decided it, and'
  } never write it as if somebody had said it.`,
  ...(opts.openPoints ? ['- Somebody else was asked: the question waits for them under the key that the person\'s message names (OP-12). Go on with your recommendation, name that key as the source of what rests on it (`point`), and propose no second one.'] : []),
  '- "That is enough questions": ask nothing more. Write now, with what you have, mark what nobody decided, and end with the questions that are still open, the most important first.',
  '- A changed answer: what you asked, wrote or proposed since then may rest on the old one. Say in one sentence what changes. Ask again only what has another answer now; change what is written with a suggestion, and say which card of a proposal does not hold any more. Then go on where you were: a question that was open and still matters is asked again.',
];

/** Where the course of questions stands, before the person's words. `asked`: cards asked in a row. `enough`: they said so with this message. */
export function agentChatCourseLines(course: { asked: number; enough: boolean }): string[] {
  if (course.enough) return ['The person was asked enough: ask_questions is refused in this answer. Write now.', ''];
  if (course.asked === 0) return ['When you ask something in this answer: one question on the card, the one whose answer changes the most, also where the skill speaks of a card with several. What a note or the description says already is no question.', ''];
  const left = AGENT_CHAT_QUESTIONS_IN_A_ROW - course.asked;
  if (left <= 0) return [`You have asked ${course.asked} questions in a row, which is the most: ask_questions is refused until you have written. Go on with what you asked for, and mark what nobody decided; after that you may ask how to go on.`, ''];
  return [`You have asked ${course.asked} ${course.asked === 1 ? 'question' : 'questions'} in a row. At most ${left} more, one on each card, and only where the answer changes what you will write. The person is waiting and sees nothing until the card is there. You read and compared everything before the first question, so do not go through it again: name in one short sentence the open decision that changes the most now, and call ask_questions at once. Open is what no source says, or what two of them say differently; what one alone says ("the other notes do not mention it") is settled and no question. Do not draft or weigh the question or its options in your thoughts: write them straight into the card.`, ''];
}

/** An answer that is none, as the person's message says it to the agent; null for a real one. */
export function wayInWords(a: { as?: 'unknown' | 'decide' | 'ask' | undefined; point?: number | undefined }): string | null {
  switch (a.as) {
    case 'unknown':
      return 'I do not know. Leave it open.';
    case 'decide':
      return 'Decide for me.';
    case 'ask':
      return `I do not know. I asked somebody who may know${a.point === undefined ? '' : `: it waits for them as OP-${a.point}`}. Go on until they answer.`;
    default:
      return null;
  }
}

/** The end of the message with which a person has had enough questions. */
export const ENOUGH_QUESTIONS = 'That is enough questions. Ask nothing more, and write now with what you have.';
/** The beginning of the message that changes earlier answers. */
export const CHANGED_ANSWERS = 'I change my answer to an earlier question:';

/**
 * Questions to the user, as in the Coding Agent:
 *
 * - `ask_followup_question` (AskFollowupQuestionTool.ts): one question with 2 to 4 suggested
 *   answers; a suggestion may name a mode the chat switches to when it is picked; `approval: true`
 *   marks a question whose "yes" lets the agent commit, push, deploy, delete data and the like.
 *   The user picks a suggestion or types their own answer, which comes back as the tool's result.
 * - `ask_questions` (AskQuestionsTool.ts, shared/questions.ts): several questions with options in
 *   one call; the answers come back as one result, or the user's own words, or a dismissal.
 *
 * The tool waits for the answer: the app shows the question in the chat (`ctx.askUser`). Stopping
 * the turn withdraws it. The texts the model reads are the Coding Agent's.
 */

import type { SessionToolContext, UserQuestionPrompt, UserQuestionSuggestion } from '../context.ts';
import type { ToolResult } from '../types.ts';
import { errorResponse, successResponse } from '../response.ts';

export interface AskFollowupQuestionArgs {
  question?: string;
  follow_up?: Array<{ text?: string; mode?: string | null }>;
  approval?: boolean | null;
  _approval?: boolean | null;
}

export interface AskQuestionsArgs {
  questions?: Array<{
    header?: string;
    question?: string;
    options?: Array<{ label?: string; description?: string }>;
    multiple?: boolean | null;
    default?: string | null;
  }>;
}

/** The result when the user dismisses the questions (Coding Agent `DISMISSED_RESULT_TEXT`). */
export const DISMISSED_RESULT_TEXT = 'User dismissed the questions.';

/** A question submitted without an answer (Coding Agent `UNANSWERED_TEXT`). */
export const UNANSWERED_TEXT = 'Unanswered';

/**
 * The Coding Agent's missing-parameter error: `formatResponse.toolError(missingToolParameterError(name))`.
 */
export function missingParameterError(paramName: string): string {
  const reminder = '# Reminder: Instructions for Tool Use\n\nTools are invoked using the platform\'s native tool calling mechanism. Each tool requires specific parameters as defined in the tool descriptions. Refer to the tool definitions provided in your system instructions for the correct parameter structure and usage examples.\n\nAlways ensure you provide all required parameters for the tool you wish to use.';
  return JSON.stringify({
    status: 'error',
    message: 'The tool execution failed',
    error: `Missing value for required parameter '${paramName}'. Please retry with complete response.\n\n${reminder}`,
  });
}

/** The user's words as the agent reads them (Coding Agent `formatUserMessage`). */
export function formatUserMessage(text: string): string {
  return `<user_message>\n${text}\n</user_message>`;
}

// Same control characters the Coding Agent strips: model text headed for the chat.
// eslint-disable-next-line no-control-regex -- matching them is the point
const INERT_CONTROLS = /[\u0000-\u0008\u000e-\u001f\u007f-\u0084\u0086-\u009f]/g;
// eslint-disable-next-line no-control-regex -- VT, FF and NEL are line breaks
const LINE_BREAKS_OUTSIDE_LF = /[\u000b\u000c\u0085]/g;
const NEXT_LINE = /\u0085/g;
// eslint-disable-next-line no-control-regex -- VT and FF are line breaks
const collapseIfLineBreak = (space: string): string => (/[\r\n\u000b\u000c]/.test(space) ? ' ' : space);

/** A one-line field (Coding Agent `normalizeLine`). */
export function normalizeLine(value: string): string {
  return value.replace(INERT_CONTROLS, '').replace(NEXT_LINE, ' ').replace(/\s+/g, collapseIfLineBreak).trim();
}

/** A multi-line field (Coding Agent `normalizeText`). */
export function normalizeText(value: string): string {
  return value.replace(INERT_CONTROLS, '').replace(/\r\n/g, '\n').replace(LINE_BREAKS_OUTSIDE_LF, '\n').replace(/\r/g, ' ');
}

/**
 * The model's question set, normalized (Coding Agent `normalizeQuestions`): one-line fields
 * collapsed, options with a repeated label dropped (the first wins), `default` kept only on a
 * single-select question and only when it names an option.
 */
export function normalizeQuestions(questions: NonNullable<AskQuestionsArgs['questions']>): UserQuestionPrompt[] {
  return questions.map(question => {
    const options = Array.isArray(question?.options) ? question.options : [];
    const seen = new Set<string>();
    const normalized: UserQuestionPrompt = {
      header: normalizeLine(typeof question?.header === 'string' ? question.header : ''),
      question: normalizeText(typeof question?.question === 'string' ? question.question : ''),
      options: options
        .map(option => ({
          label: normalizeLine(typeof option?.label === 'string' ? option.label : ''),
          description: normalizeText(typeof option?.description === 'string' ? option.description : ''),
        }))
        .filter(option => {
          if (seen.has(option.label)) return false;
          seen.add(option.label);
          return true;
        }),
    };
    if (question?.multiple === true) normalized.multiple = true;
    if (!normalized.multiple && typeof question?.default === 'string') {
      const label = normalizeLine(question.default);
      if (label && normalized.options.some(option => option.label === label)) normalized.default = label;
    }
    return normalized;
  });
}

/** `"<question>"="<a, b>"` per question (Coding Agent `formatQuestionAnswers`). */
export function formatQuestionAnswers(questions: UserQuestionPrompt[], answers: string[][]): string {
  return questions
    .map((question, index) => {
      const answer = answers[index];
      const value = Array.isArray(answer) && answer.length > 0 ? answer.join(', ') : UNANSWERED_TEXT;
      return `${JSON.stringify(question.question)}=${JSON.stringify(value)}`;
    })
    .join(', ');
}

/** Answers lined up with the questions (Coding Agent `alignQuestionAnswers`). */
export function alignQuestionAnswers(questionCount: number, answers: unknown): string[][] {
  const source = Array.isArray(answers) ? answers : [];
  return Array.from({ length: questionCount }, (_unused, index) => {
    const answer = source[index];
    return Array.isArray(answer) ? answer.filter((label): label is string => typeof label === 'string') : [];
  });
}

const STOPPED_TEXT = 'The user stopped the turn before answering the question.';

/** A follow-up question in a chat nobody watches, unanswered (Coding Agent `UNWATCHED_FOLLOWUP_ANSWER`). */
export const UNWATCHED_FOLLOWUP_ANSWER =
  'Nobody answered: nobody is watching this chat, so nothing was chosen, and asking again will not get an answer. Go on with the most cautious reading of the task and say in your result what you assumed. Do not create, delete or change anything the task did not ask for because of that assumption: if the task cannot be finished without an answer, finish with attempt_completion and say what waits for a person.';

/** Questions nobody was there to answer (Coding Agent `UNANSWERED_RESULT_TEXT`). */
export const UNANSWERED_RESULT_TEXT =
  'Nobody answered the questions: no one was there to answer them, so nothing was chosen. '
  + 'Do not present any answer as the user\'s choice. '
  + 'Continue with the option you recommended for each question, or the most cautious reading of the request where you recommended none, '
  + 'and say in your next message which answers you assumed. '
  + 'Do not create, delete or change anything the request did not ask for because of an assumed answer: if that would be needed, stop and say it waits for the person.';

export async function handleAskFollowupQuestion(ctx: SessionToolContext, args: AskFollowupQuestionArgs): Promise<ToolResult> {
  const question = typeof args?.question === 'string' ? args.question : '';
  if (!question) return errorResponse(missingParameterError('question'));
  if (!Array.isArray(args?.follow_up)) return errorResponse(missingParameterError('follow_up'));
  // Preserve ordinary questions from callers that omit the approval fields.
  // An explicit true in either supported field still marks an approval.
  const requiresApproval = args.approval === true || args._approval === true;
  if (!ctx.askUser) return errorResponse('Questions to the user are not available in this context.');

  const suggestions: UserQuestionSuggestion[] = args.follow_up
    .filter(s => typeof s?.text === 'string' && s.text.trim())
    .map(s => ({ answer: s.text as string, ...(typeof s.mode === 'string' && s.mode.trim() ? { mode: s.mode.trim() } : {}) }));
  const answer = await ctx.askUser({
    kind: 'followup',
    question,
    suggestions,
    ...(requiresApproval ? { approval: true } : {}),
  });
  const note = answer.note ? `\n\n${answer.note}` : '';
  if (answer.action === 'unanswered') return successResponse(UNWATCHED_FOLLOWUP_ANSWER + note);
  // A follow-up question has no dismiss: the user answers it, or stops the turn
  if (answer.action !== 'answer') return successResponse(STOPPED_TEXT);
  let text = formatUserMessage(answer.text ?? '');
  // A picked suggestion that names a mode switches the chat to it (the Coding Agent's chat does on click)
  if (answer.mode && ctx.switchMode) {
    const switched = await ctx.switchMode(answer.mode).catch((error: unknown) => ({ ok: false as const, error: error instanceof Error ? error.message : String(error) }));
    if (switched.ok && !switched.unchanged) {
      text += `\n\nThe user's answer switched this chat to ${switched.name} mode. Its role, tools and instructions take effect with the next message: end this reply now, and the app continues the task in ${switched.name} mode on its own. Do not ask the user to send anything.`;
    } else if (!switched.ok) {
      text += `\n\nThe answer named the "${answer.mode}" mode, but the chat could not switch to it: ${switched.error}`;
    }
  }
  return successResponse(text + note);
}

export async function handleAskQuestions(ctx: SessionToolContext, args: AskQuestionsArgs): Promise<ToolResult> {
  const raw = args?.questions;
  if (!raw || !Array.isArray(raw) || raw.length === 0) return errorResponse(missingParameterError('questions'));
  if (!ctx.askUser) return errorResponse('Questions to the user are not available in this context.');

  const questions = normalizeQuestions(raw);
  const answer = await ctx.askUser({ kind: 'questions', questions });
  const note = answer.note ? `\n\n${answer.note}` : '';
  if (answer.action === 'cancel') return successResponse(STOPPED_TEXT);
  if (answer.action === 'dismiss') return successResponse(DISMISSED_RESULT_TEXT);
  if (answer.action === 'unanswered') return successResponse(`${UNANSWERED_RESULT_TEXT} You asked: ${formatQuestionAnswers(questions, [])}.`);
  if (typeof answer.text === 'string' && answer.text.trim()) {
    return successResponse(
      'The user answered in their own words rather than picking options. '
      + `You asked: ${formatQuestionAnswers(questions, [])}. `
      + `They replied:\n${formatUserMessage(answer.text)}${note}`,
    );
  }
  const answers = alignQuestionAnswers(questions.length, answer.answers);
  return successResponse(
    `User has answered your questions: ${formatQuestionAnswers(questions, answers)}. `
    + `You can now continue with the user's answers in mind.${note}`,
  );
}

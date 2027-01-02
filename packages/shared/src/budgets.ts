/**
 * What a person reads when a budget in money is at its end (CTL-1, docs/cloud/budgets.md, "In a workspace"): whose it is, that nothing is lost, and when
 * the work goes on. The same sentences in a chat, in a project's chat and in the web app.
 */
import type { BudgetEndNotice } from '@nexgile/core/types';

export type { BudgetEndNotice };
type Say = (key: string, values?: Record<string, string>) => string;

/** The local day of a moment, as `2026-12-30`. */
const dayIn = (at: Date, timeZone: string): string => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);

/** The day after one that `dayIn` names. Not 24 hours later: a day has 23 or 25 of them where the clocks change. */
const dayAfter = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

const zoneOf = (timeZone: string): string => {
  try {
    new Intl.DateTimeFormat('en', { timeZone });
    return timeZone;
  } catch {
    return 'UTC';
  }
};

/** An amount without needless cents: 25, 25.50, 1,400. One is "1.00": the sentences say "{{amount}} US dollars" of every amount. */
export const budgetAmount = (usd: number, language: string): string =>
  new Intl.NumberFormat(language, { minimumFractionDigits: Number.isInteger(usd) && usd !== 1 ? 0 : 2, maximumFractionDigits: 2 }).format(usd);

/** When the next period begins, in the words "tomorrow at 0:00" or "on Monday, 5 January at 0:00". */
export function budgetGoesOn(end: Pick<BudgetEndNotice, 'resetsAt' | 'timeZone'>, say: Say, language: string, now: Date = new Date()): string {
  const at = new Date(end.resetsAt);
  const timeZone = zoneOf(end.timeZone);
  const time = new Intl.DateTimeFormat(language, { timeZone, hour: 'numeric', minute: '2-digit' }).format(at);
  if (dayIn(at, timeZone) === dayIn(now, timeZone)) return say('chat.budgetEnd.goesOnToday', { time });
  if (dayIn(at, timeZone) === dayAfter(dayIn(now, timeZone))) return say('chat.budgetEnd.goesOnTomorrow', { time });
  return say('chat.budgetEnd.goesOnAt', { time, date: new Intl.DateTimeFormat(language, { timeZone, weekday: 'long', day: 'numeric', month: 'long' }).format(at) });
}

/** The kinds of work that a budget can be for alone, by the key of their name. */
const WORKS = new Set(['chat', 'thread', 'automation', 'cloud_run', 'review', 'scan', 'specs', 'studio', 'transcription', 'talk', 'typing', 'other']);

export interface BudgetEndWords {
  /** "Your 25 US dollars for today are used." */
  title: string;
  /** Which work the budget is for, when it is not for all of it; that nothing is lost, and when it goes on. */
  text: string;
}

/**
 * `isOwn`: the reader is the person whose budget it is, or whose work counts in the group's; nobody else learns the amount, or which group it is. `goesOn`: what the reader is told of the time to come, nothing once the
 * work went on or is not to go on by itself.
 */
export function budgetEndWords(end: Omit<BudgetEndNotice, 'amountUsd'> & { amountUsd?: number | null }, o: { say: Say; language: string; isOwn: boolean; goesOn?: boolean; now?: Date }): BudgetEndWords {
  const { say, language, isOwn } = o;
  const amount = end.amountUsd ?? null;
  const title =
    end.scope === 'organization'
      ? say(`chat.budgetEnd.organization.${end.period}`)
      : end.scope === 'goal'
        ? say(`chat.budgetEnd.goal.${end.period}`)
      : end.scope === 'group'
        ? !isOwn
          ? say(`chat.budgetEnd.itsGroup.${end.period}`)
          : end.group
            ? say(`chat.budgetEnd.group.${end.period}`, { group: end.group })
            : say(`chat.budgetEnd.yourGroup.${end.period}`)
      : !isOwn
        ? say(`chat.budgetEnd.person.${end.period}`)
        : amount === null
          ? say(`chat.budgetEnd.yours.${end.period}`)
          : say(`chat.budgetEnd.own.${end.period}`, { amount: budgetAmount(amount, language) });
  const only = end.work !== 'all' && WORKS.has(end.work) ? say('chat.budgetEnd.onlyFor', { work: say(`chat.budgetEnd.works.${end.work}`) }) : '';
  const goesOn = o.goesOn === false ? '' : budgetGoesOn(end, say, language, o.now);
  return { title, text: [only, say(end.isCut ? 'chat.budgetEnd.stepFinished' : 'chat.budgetEnd.kept'), goesOn].filter(Boolean).join(' ') };
}

/** The same in one line, for work that is not kept until the budget is new: a recording that nobody transcribed. */
export function budgetEndLine(end: Parameters<typeof budgetEndWords>[0], o: { say: Say; language: string; isOwn: boolean; now?: Date }): string {
  const only = end.work !== 'all' && WORKS.has(end.work) ? o.say('chat.budgetEnd.onlyFor', { work: o.say(`chat.budgetEnd.works.${end.work}`) }) : '';
  return [budgetEndWords(end, o).title, only, budgetGoesOn(end, o.say, o.language, o.now)].filter(Boolean).join(' ');
}

/** English, for a place that has no translations at hand; the locale files hold the same texts (a test compares them). */
export const BUDGET_END_ENGLISH: Record<string, string> = {
  'chat.budgetEnd.own.day': 'Your {{amount}} US dollars for today are used.',
  'chat.budgetEnd.own.week': 'Your {{amount}} US dollars for this week are used.',
  'chat.budgetEnd.own.month': 'Your {{amount}} US dollars for this month are used.',
  'chat.budgetEnd.yours.day': 'Your budget for today is used.',
  'chat.budgetEnd.yours.week': 'Your budget for this week is used.',
  'chat.budgetEnd.yours.month': 'Your budget for this month is used.',
  'chat.budgetEnd.person.day': "Today's budget of the person whom this work is for is used.",
  'chat.budgetEnd.person.week': "This week's budget of the person whom this work is for is used.",
  'chat.budgetEnd.person.month': "This month's budget of the person whom this work is for is used.",
  'chat.budgetEnd.group.day': 'The budget of {{group}} for today is used.',
  'chat.budgetEnd.group.week': 'The budget of {{group}} for this week is used.',
  'chat.budgetEnd.group.month': 'The budget of {{group}} for this month is used.',
  'chat.budgetEnd.yourGroup.day': 'The budget of your group for today is used.',
  'chat.budgetEnd.yourGroup.week': 'The budget of your group for this week is used.',
  'chat.budgetEnd.yourGroup.month': 'The budget of your group for this month is used.',
  'chat.budgetEnd.itsGroup.day': "Today's budget of the group that this work counts in is used.",
  'chat.budgetEnd.itsGroup.week': "This week's budget of the group that this work counts in is used.",
  'chat.budgetEnd.itsGroup.month': "This month's budget of the group that this work counts in is used.",
  'chat.budgetEnd.goal.week': 'The money that the goal of this workstream may cost in a week is used.',
  'chat.budgetEnd.organization.day': "The organisation's budget for today is used.",
  'chat.budgetEnd.organization.week': "The organisation's budget for this week is used.",
  'chat.budgetEnd.organization.month': "The organisation's budget for this month is used.",
  'chat.budgetEnd.onlyFor': 'It is the budget for {{work}}; other work goes on.',
  'chat.budgetEnd.works.chat': 'chats',
  'chat.budgetEnd.works.thread': 'threads',
  'chat.budgetEnd.works.automation': 'automations',
  'chat.budgetEnd.works.cloud_run': 'runs in the cloud',
  'chat.budgetEnd.works.review': 'reviews',
  'chat.budgetEnd.works.scan': 'scans',
  'chat.budgetEnd.works.specs': 'Specs',
  'chat.budgetEnd.works.studio': 'Studio',
  'chat.budgetEnd.works.transcription': 'transcriptions',
  'chat.budgetEnd.works.talk': 'talking with the agent',
  'chat.budgetEnd.works.typing': 'suggestions while typing',
  'chat.budgetEnd.works.other': 'other work',
  'chat.budgetEnd.stepFinished': 'The step was finished, and nothing is lost.',
  'chat.budgetEnd.kept': 'Nothing is lost.',
  'chat.budgetEnd.goesOnToday': 'It goes on today at {{time}}.',
  'chat.budgetEnd.goesOnTomorrow': 'It goes on tomorrow at {{time}}.',
  'chat.budgetEnd.goesOnAt': 'It goes on again on {{date}} at {{time}}.',
};

export const sayBudgetEnglish: Say = (key, values = {}) => (BUDGET_END_ENGLISH[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name] ?? '');

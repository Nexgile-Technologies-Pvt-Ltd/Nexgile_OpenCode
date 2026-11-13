/**
 * What the team tools answer (Coding Agent `src/i18n/locales/en/tools.json` `teamMessage` and
 * `teamTasks`, and `NewParallelTasksTool.ts`), verbatim.
 *
 * Browser-safe: no Node dependencies.
 */

import { TEAM_MESSAGE_TOOL, TEAM_TASKS_TOOL } from './format-team.ts';
import { MAX_TEAM_MEMBERS, TEAM_STOP_ANSWER_MS } from './team-registry.ts';

/** Longest a member may block in `wait_for_reply`: three minutes. */
export const TEAM_REPLY_TIMEOUT_MS = 180_000;

const minutes = (ms: number) => Math.round(ms / 60_000);

export const teamMessageTexts = {
  sent: (id: string, to: string) => `Message ${id} sent to "${to}".`,
  broadcast: (id: string, recipients: string) => `Message ${id} sent to every running teammate: ${recipients}.`,
  deliveredAutomatically: 'Replies are delivered to you automatically inside <team_messages>; continue with your own work.',
  replyArrived: "A reply has arrived. It is delivered to you inside <team_messages> right after this turn's tool results (if the teammate finished or was stopped instead of answering, that notice is there, as is one saying it waits for the user to approve something). If the answer you need is not among those messages, continue with other work: it will be delivered automatically when it arrives. Do not re-send the question.",
  replyPending: "A teammate's message arrived; it will be delivered with your next turn.",
  waitTimedOut: (ms = TEAM_REPLY_TIMEOUT_MS) => `No reply arrived within ${minutes(ms)} minutes. Continue with your own work; the reply will be delivered automatically when it arrives. Do not re-send the question.`,
  noTeammates: 'No teammate you asked is still running, so nobody is left to answer. Continue on your own.',
  teamClosed: 'The agent team has been closed, so no reply will come. Continue on your own.',
  stopSent: (id: string, to: string) => `Stop request ${id} sent to "${to}". It either finishes with attempt_completion (its result reaches you as usual, marked as finished on request) or replies to you saying why it cannot stop yet, and you decide. If it does neither within ${minutes(TEAM_STOP_ANSWER_MS)} minutes, it is stopped and you are told.`,
  stopUnanswered: (id: string, reason: string) => `It was stopped because it did not answer your stop request (${id}: "${reason}") within ${minutes(TEAM_STOP_ANSWER_MS)} minutes: it neither finished nor replied to you.`,
  sentWoke: (id: string, to: string) => `Message ${id} sent to "${to}", which had finished: it runs again with your message and everything it did before, and reports again when it is done.`,
  broadcastWoke: (names: string) => `${names} had finished and run again to read it.`,
  notInTeam: 'team_message only works inside an active agent team, and this task is not a member of one. Report to your parent task through attempt_completion instead.',
  teamEnded: (how: string) => `team_message only works inside an active agent team, and the team you were in has ended (${how}), so nobody can receive this message. Report to your parent task through attempt_completion instead.`,
  teamEndedLead: (how: string) => `team_message only works inside an active agent team, and the team this chat led has ended (${how}), so nobody can receive this message, and team_tasks is gone too. Carry on with the work yourself.`,
  endedHow: { completed: 'every member has finished or stopped', cancelled: 'it was closed before its members finished' } as Record<'completed' | 'cancelled', string>,
};

export const teamTasksTexts = {
  listed: (count: number) => `The team task list has ${count} item(s):`,
  leadWaits: 'You lead this team: each member\'s result reaches you on its own, so you need not list the tasks to see how it is doing. With nothing left to do but wait for them, call attempt_completion now: it waits until every member has reported, then hands you their results to finish with. Listing again to wait stops this chat as stuck in a loop.',
  empty: 'The team task list is empty. Use operation "add" when work should be split between teammates or handed off.',
  added: (id: string, title: string) => `Added ${id} "${title}" to the team task list as pending.`,
  addedBlocked: (id: string, title: string, blockers: string) => `Added ${id} "${title}" to the team task list as pending. It waits for ${blockers}: it can be claimed once they are completed.`,
  claimed: (id: string, title: string) => `Claimed ${id} "${title}": it is yours and in progress.`,
  updated: (id: string, title: string, status: string) => `Updated ${id} "${title}" (now ${status}).`,
  notInTeam: 'team_tasks only works inside an active agent team, and this task is not a member of one. Use update_todo_list for your own checklist.',
  unknownOperation: (operation: string) => `Unknown team_tasks operation "${operation}". Must be one of: list, add, claim, update.`,
  blockedByWithClaim: 'blocked_by cannot be given with claim: an item that waits for others cannot be claimed. Set it with update.',
};

/** attempt_completion of a member with teammate mail unread (Coding Agent `handOverUnreadTeamMail`). */
export const UNREAD_TEAM_MAIL_BEFORE_FINISH = 'New teammate messages arrived before you finished, so your result was NOT sent. Handle them (or confirm they need no action from you), then call attempt_completion again.';

/** attempt_completion of a lead whose members wrote to it while it waited (Coding Agent `handOverBackgroundResults`). */
export function leadMailBeforeFinish(pending: boolean): string {
  return `Your team members messaged you${pending ? ', and more reached you (it follows this result),' : ''} before you finished, so your result was NOT sent. Answer what needs an answer, then call attempt_completion again: it waits for the members still working.`;
}

/** new_parallel_tasks refusals and notes about a team (Coding Agent `NewParallelTasksTool.ts`). */
export const teamBatchTexts = {
  alreadyLeads: `No child was started: you already lead an Agent Team that is still working, and you lead one team at a time. Give its members more work with ${TEAM_TASKS_TOOL} or ${TEAM_MESSAGE_TOOL}, or start these children with team null.`,
  memberCannotLead: 'No child was started: you are a member of an Agent Team, and a member does not lead a team of its own beside it. Start these children with team null, or without background.',
  tooMany: (count: number) => `An Agent Team has at most ${MAX_TEAM_MEMBERS} members (got ${count}). Split the work into a team of at most ${MAX_TEAM_MEMBERS}, or pass team null to run them as independent children.`,
  planNeedsTeam: 'team_plan starts an Agent Team\'s shared task list, so it needs team true. Pass team_plan null to start independent children.',
  planRefused: (error: string) => `team_plan was refused, and no child was started: ${error}`,
  needsTwo: 'team: true was not applied: an Agent Team needs at least 2 children, so this child runs on its own.',
};


/** The team tools' descriptions (Coding Agent `native-tools/team_message.ts`, `team_tasks.ts`), verbatim. */
/** `blocked_by` as `team_tasks` reads it: "T1, T2", "[T1]", "none" (clears) or nothing. */
export function blockersOf(value: unknown): string[] | undefined {
  const given = typeof value === 'string' ? value.trim() : '';
  if (!given || given === 'null') return undefined;
  if (/^(none|\[\s*\]|-)$/i.test(given)) return [];
  return given
    .replace(/^\[|\]$/g, '')
    .split(/[\s,;]+/)
    .map(id => id.replace(/^["']|["']$/g, ''))
    .filter(id => id.length > 0);
}

/** `team_plan` as the call carries it: an array, or the JSON text of one. */
export function teamPlanOf(raw: unknown): Array<{ title?: unknown; note?: unknown; blocked_by?: unknown }> | undefined {
  let value = raw;
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text.startsWith('[')) return undefined;
    try {
      value = JSON.parse(text);
    } catch {
      return undefined;
    }
  }
  if (!Array.isArray(value) || value.length === 0) return undefined;
  return value.map(entry => (entry !== null && typeof entry === 'object' && !Array.isArray(entry) ? entry : {}));
}

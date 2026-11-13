/**
 * TeamRegistry — the live state of every Agent Team in this window (Coding Agent
 * `src/core/agent-teams/TeamRegistry.ts`, ported).
 *
 * A team is the set of siblings ONE `new_parallel_tasks(team: true)` call started. The registry
 * owns their mailboxes and their shared task list; the sessions own nothing team-related. The
 * chat that started a waited-for batch is not a member: it reads the team's record in the
 * aggregated result. A team started in the background (G9) is the other way round: its starter
 * keeps working beside it as the member "lead", every member's result goes to it, and the team
 * ends when the last other member has finished or stopped (`takeEndedLeadTeam`), or the lead does.
 *
 * Pure module: no Node or session imports. Teardown is driven from server-core's delegation.
 *
 * Not ported: the team's file beside the parent's history (#124; this app's sub-tasks do not
 * resume a batch after a restart), auto mode's review of team messages (G-38), a member's
 * approval brought to the lead's chat (G-42) and members in their own git worktrees (#363).
 *
 * Browser-safe: no Node dependencies.
 */

import {
  TEAM_BROADCAST_RECIPIENT,
  TEAM_LEAD_MEMBER,
  TEAM_PERSON_SENDER,
  type TeamMember,
  type TeamMessage,
  type TeamSnapshot,
  type TeamStatus,
  type TeamStopOutcome,
  type TeamTask,
  type TeamTaskStatus,
} from './types.ts';

/** Longest message text accepted. Longer text is rejected, not truncated. */
/** A logged message with the recipients that ended with it unread. */
export type TeamMessageRecord = TeamMessage & { undeliveredTo?: string[] };

export const MAX_TEAM_MESSAGE_LENGTH = 4000;
/** Most messages kept in a team's log (the oldest are dropped from the log only). */
export const MAX_TEAM_MESSAGE_LOG = 200;
/** Most items on one team's shared task list. */
export const MAX_TEAM_TASKS = 50;
export const MAX_TEAM_TASK_TITLE_LENGTH = 200;
export const MAX_TEAM_TASK_NOTE_LENGTH = 1000;
/** Most items one team task can wait for (G9). */
export const MAX_TEAM_TASK_BLOCKERS = 10;
/** Most members in one team (new_parallel_tasks caps a batch at 5). */
export const MAX_TEAM_MEMBERS = 5;
/** Dissolved teams kept for the UI to show after the fact. */
const RECENT_TEAMS_KEPT = 20;
/** Longest completion summary kept on a finished member. */
const MAX_RESULT_SUMMARY_LENGTH = 1500;

/** Name reserved for notices the team itself posts. */
export const TEAM_SYSTEM_SENDER = 'system';
/** Who added the items the orchestrator planned when it started the team (`team_plan`, G9). */
export const TEAM_LEAD_NAME = 'orchestrator';

const RESERVED_NAMES = new Set([
  TEAM_BROADCAST_RECIPIENT,
  TEAM_SYSTEM_SENDER,
  'you',
  'everyone',
  TEAM_LEAD_NAME,
  TEAM_LEAD_MEMBER,
  TEAM_PERSON_SENDER,
]);
/** Recipient spellings, besides TEAM_BROADCAST_RECIPIENT, that address everyone. */
const BROADCAST_ALIASES = new Set([TEAM_BROADCAST_RECIPIENT, 'everyone', '*']);
/** Longest member name, suffixes ("-2", "-agent") included. */
const MAX_MEMBER_NAME_LENGTH = 32;
/** A setTimeout longer than this fires after ~1ms, so waits are capped to it. */
const MAX_TIMER_MS = 2_147_483_647;
/** How long a member the lead asked to stop has to finish or reply before it is stopped (G-36). */
export const TEAM_STOP_ANSWER_MS = 180_000;

export interface TeamMemberSpec {
  taskId: string;
  /** Requested name; sanitized and de-duplicated by createTeam. */
  name?: string | null;
  mode: string;
  /** The member's assignment; its first line becomes the brief teammates see. */
  message: string;
}

/** An item the orchestrator plans for a team it starts (G9): ids follow the list's order. */
export interface TeamPlanItem {
  title: string;
  note?: string | null;
  /** Ids of other planned items ("T1"…), earlier or later in the list. */
  blockedBy?: readonly string[] | null;
}

export interface CreateTeamParams {
  parentTaskId: string;
  members: TeamMemberSpec[];
  /** The team task list it starts with, as `planTasks` accepts it. */
  tasks?: readonly TeamPlanItem[];
  /** Opaque owner handle (who runs the batch), whose waker brings finished members back. */
  owner?: object;
  /** The parent keeps working beside the team as its member "lead" (G9): its mode. */
  lead?: { mode: string };
}

/** What a team started in the background left its lead when it ended (G9). */
export interface EndedLeadTeam {
  team: TeamSnapshot;
  /** Teammate messages to the lead it had not read yet. */
  unread: TeamMessage[];
}

export interface TeamMembership {
  teamId: string;
  parentTaskId: string;
  self: TeamMember;
  teammates: TeamMember[];
}

export type TeamResult<T> = ({ ok: true } & T) | { ok: false; error: string };

/** What one `team_tasks` update asks to change. Absent, null or blank means "leave it". */
export interface TeamTaskChanges {
  status?: TeamTaskStatus | null;
  note?: string | null;
  title?: string | null;
  /** The items it waits for, replacing the list it had; `[]` clears it (G9). */
  blockedBy?: readonly string[] | null;
}

export type WaitOutcome = 'message' | 'timeout' | 'aborted' | 'dissolved' | 'no_teammates';

/** A member the lead asked to stop, that has not answered yet (G-36). */
export interface TeamStopRequest {
  messageId: string;
  reason: string;
  requestedAt: number;
}

/** Who did not answer a stop request in time (G-36): what the caller stops. */
export interface UnansweredStopRequest extends TeamStopRequest {
  teamId: string;
  parentTaskId: string;
  taskId: string;
  name: string;
}

/** A finished member that a message brought back to work (G-37). */
export interface WokenMember {
  teamId: string;
  parentTaskId: string;
  taskId: string;
  name: string;
  /** Who wrote the message that brought it back: a member's name, or TEAM_PERSON_SENDER. */
  by: string;
  messageId: string;
}

/**
 * How a finished member of a team that is still working is brought back by a message to it
 * (G-37). Registered by the team's owner with `setWaker`; while none is, a finished member is
 * refused as it always was.
 */
export interface TeamWaker {
  /** The refusal, when running `members` again now is not possible; undefined to go ahead. */
  refuse(members: readonly TeamMember[], from: 'member' | 'person'): string | undefined;
  /** Run `member` again, with the message that woke it queued for it. Must not throw. */
  wake(member: WokenMember): void;
}

export interface TeamRegistryEvents {
  /** Anything about the team changed: roster, task list, messages, status. */
  changed: [teamId: string, parentTaskId: string];
  /** A message was posted (after it is queued for its recipients). */
  message: [teamId: string, message: TeamMessage];
  /** Mail was queued for these members (task ids): what delivers it to their sessions listens. */
  mail: [teamId: string, taskIds: string[]];
}

interface TeamState {
  teamId: string;
  parentTaskId: string;
  status: TeamStatus;
  createdAt: number;
  owner?: object;
  members: TeamMember[];
  tasks: TeamTask[];
  messages: TeamMessage[];
  /** taskId -> messages queued for that member and not yet delivered, oldest first. */
  mailboxes: Map<string, TeamMessage[]>;
  /** messageId -> names of the recipients that retired with it unread. */
  undelivered: Map<string, string[]>;
  /** taskId -> the lead's open stop request to that member, with its timer (G-36). */
  stopRequests: Map<string, TeamStopRequest & { timer: ReturnType<typeof setTimeout> }>;
  /** taskId -> who brought that member back after it had finished, while that run lasts (G-37). */
  reruns: Map<string, { by: string; messageId: string }>;
  nextMessageSeq: number;
  nextTaskSeq: number;
}

/** Turn a requested name (or the mode) into a unique kebab-case address. */
export function assignMemberNames(specs: Array<{ name?: string | null; mode: string }>): string[] {
  const sanitize = (raw: unknown) => {
    const clean = typeof raw !== 'string'
      ? ''
      : raw
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, MAX_MEMBER_NAME_LENGTH)
        .replace(/-+$/g, '');
    // The literal "null" means "no name" (a provider that cannot emit JSON null sends the string)
    return clean === 'null' ? '' : clean;
  };
  const withSuffix = (base: string, suffix: string) =>
    `${base.slice(0, MAX_MEMBER_NAME_LENGTH - suffix.length).replace(/-+$/g, '')}${suffix}`;
  const unreserved = (base: string) => (RESERVED_NAMES.has(base) ? withSuffix(base, '-agent') : base);

  const taken = new Set<string>();
  const claim = (base: string) => {
    let candidate = base;
    for (let suffix = 2; taken.has(candidate); suffix++) candidate = withSuffix(base, `-${suffix}`);
    taken.add(candidate);
    return candidate;
  };

  const names: string[] = new Array(specs.length);
  const requested = specs.map(spec => sanitize(spec.name));

  // Pass 1: names the orchestrator chose; they go first, as the assignments name them
  specs.forEach((_, i) => {
    if (requested[i]) names[i] = claim(unreserved(requested[i]!));
  });

  // Pass 2: everyone else is named after their mode ("code-1", "code-2" when it appears twice)
  const modeBaseOf = (spec: { mode: string }) => sanitize(spec.mode) || 'member';
  const modeCounts = new Map<string, number>();
  specs.forEach((spec, i) => {
    if (!requested[i]) {
      const base = modeBaseOf(spec);
      modeCounts.set(base, (modeCounts.get(base) ?? 0) + 1);
    }
  });
  const nextNumber = new Map<string, number>();
  specs.forEach((spec, i) => {
    if (requested[i]) return;
    const base = modeBaseOf(spec);
    if ((modeCounts.get(base) ?? 0) < 2) {
      names[i] = claim(unreserved(base));
      return;
    }
    let n = nextNumber.get(base) ?? 1;
    while (taken.has(withSuffix(base, `-${n}`))) n++;
    nextNumber.set(base, n + 1);
    names[i] = claim(withSuffix(base, `-${n}`));
  });
  return names;
}

const TEAM_TASK_STATUSES: readonly TeamTaskStatus[] = ['pending', 'in_progress', 'completed'];

/** A task title is one line: line breaks and runs of whitespace collapse to a single space. */
function cleanTitleOf(title: unknown): string {
  return typeof title === 'string' ? title.replace(/\s+/g, ' ').trim() : '';
}

/** A completion summary as a finished member keeps it: trimmed, and cut to the limit. */
function summaryOf(resultSummary: unknown): string | undefined {
  const trimmed = typeof resultSummary === 'string' ? resultSummary.trim() : '';
  if (!trimmed) return undefined;
  return trimmed.length > MAX_RESULT_SUMMARY_LENGTH ? `${trimmed.slice(0, MAX_RESULT_SUMMARY_LENGTH - 1)}…` : trimmed;
}

/** A status as a sentence reads it. */
function teamTaskStatusWord(status: TeamTaskStatus): string {
  return status === 'in_progress' ? 'in progress' : status;
}

function copyTask(task: TeamTask): TeamTask {
  return task.blockedBy ? { ...task, blockedBy: [...task.blockedBy] } : { ...task };
}

function copyMessage<T extends TeamMessage>(message: T): T {
  return { ...message };
}

function plainMessage(message: TeamMessage): TeamMessage {
  return {
    id: message.id,
    ts: message.ts,
    from: message.from,
    to: message.to,
    text: message.text,
    ...(message.stopRequest === true ? { stopRequest: true as const } : {}),
    ...(message.stopRequest === true && message.stopOutcome ? { stopOutcome: message.stopOutcome } : {}),
  };
}

/** How a refusal tells a retired member what became of it. */
function retiredSelf(status: TeamMember['status']): string {
  return status === 'stopped' ? 'You were stopped' : 'You have already finished';
}

/** First non-empty line of a message, trimmed to a readable brief. */
export function briefOf(message: string, max = 160): string {
  const firstLine = (typeof message === 'string' ? message : '')
    .split(/\r\n|\r|\n/)
    .map(line => line.replace(/^[#>*\-\s]+/, '').trim())
    .find(line => line.length > 0) ?? '';
  return firstLine.length > max ? `${firstLine.slice(0, max - 1)}…` : firstLine;
}

type Listener<K extends keyof TeamRegistryEvents> = (...args: TeamRegistryEvents[K]) => void;

export class TeamRegistry {
  private readonly teams = new Map<string, TeamState>();
  /** taskId -> teamId, for ACTIVE teams only. */
  private readonly memberIndex = new Map<string, string>();
  /** parentTaskId -> teamId of its active team. */
  private readonly parentIndex = new Map<string, string>();
  /** Snapshots of dissolved teams, newest last. */
  private readonly recent: TeamSnapshot[] = [];
  /** taskId -> wake handlers of members blocked in waitForMessage. */
  private readonly waiters = new Map<string, Set<(outcome: WaitOutcome) => void>>();
  /** lead's taskId -> what its ended team left it, until `takeEndedLeadTeam` (G9). */
  private readonly endedLeadTeams = new Map<string, EndedLeadTeam>();
  /** owner -> how it runs a finished member of its teams again (G-37). */
  private readonly wakers = new WeakMap<object, TeamWaker>();
  private readonly listeners: { [K in keyof TeamRegistryEvents]: Array<{ listener: Listener<K>; once: boolean }> } = { changed: [], message: [], mail: [] };

  /** Listen to an event (an EventEmitter's `on`, which this browser-safe module does without). */
  on<K extends keyof TeamRegistryEvents>(event: K, listener: Listener<K>): this {
    (this.listeners[event] as Array<{ listener: Listener<K>; once: boolean }>).push({ listener, once: false });
    return this;
  }

  once<K extends keyof TeamRegistryEvents>(event: K, listener: Listener<K>): this {
    (this.listeners[event] as Array<{ listener: Listener<K>; once: boolean }>).push({ listener, once: true });
    return this;
  }

  off<K extends keyof TeamRegistryEvents>(event: K, listener: Listener<K>): this {
    const list = this.listeners[event] as Array<{ listener: Listener<K>; once: boolean }>;
    const index = list.findIndex(entry => entry.listener === listener);
    if (index >= 0) list.splice(index, 1);
    return this;
  }

  listenerCount(event: keyof TeamRegistryEvents): number {
    return this.listeners[event].length;
  }

  // ── lifecycle ────────────────────────────────────────────────────────────

  createTeam(params: CreateTeamParams): TeamSnapshot {
    const { parentTaskId, members: specs, owner, lead } = params;
    const plan = this.planTasks(params.tasks ?? [], lead ? TEAM_LEAD_MEMBER : TEAM_LEAD_NAME);
    if (!plan.ok) throw new Error(`[TeamRegistry] ${plan.error}`);
    if (specs.length < 2) throw new Error('[TeamRegistry] a team needs at least 2 members');
    if (specs.length > MAX_TEAM_MEMBERS) throw new Error(`[TeamRegistry] a team has at most ${MAX_TEAM_MEMBERS} members`);
    const ids = new Set(specs.map(s => s.taskId));
    if (ids.size !== specs.length) throw new Error('[TeamRegistry] duplicate member task id');
    if (ids.has(parentTaskId)) throw new Error("[TeamRegistry] a team's parent cannot be one of its members");
    // A task answers to one team: a member of a team cannot lead another
    if (lead) {
      const leadsFrom = this.memberIndex.get(parentTaskId);
      const other = leadsFrom ? this.teams.get(leadsFrom) : undefined;
      if (other && other.parentTaskId !== parentTaskId) throw new Error('[TeamRegistry] a member of a team cannot lead another');
    }

    // A parent that fans out again gets a fresh team
    const previous = this.parentIndex.get(parentTaskId);
    if (previous) this.dissolveTeam(previous, 'cancelled');
    for (const spec of specs) {
      const stale = this.memberIndex.get(spec.taskId);
      if (stale) this.dissolveTeam(stale, 'cancelled');
    }

    const names = assignMemberNames(specs);
    const now = Date.now();
    const team: TeamState = {
      teamId: crypto.randomUUID(),
      parentTaskId,
      status: 'active',
      createdAt: now,
      owner,
      members: [
        ...(lead
          ? [{
            taskId: parentTaskId,
            name: TEAM_LEAD_MEMBER,
            mode: lead.mode,
            brief: "Leads the team: started it, works beside it, and gets every member's result.",
            status: 'running' as const,
            lead: true,
          }]
          : []),
        ...specs.map((spec, i) => ({
          taskId: spec.taskId,
          name: names[i]!,
          mode: spec.mode,
          brief: briefOf(spec.message),
          status: 'running' as const,
        })),
      ],
      tasks: plan.tasks,
      messages: [],
      mailboxes: new Map([...(lead ? [parentTaskId] : []), ...specs.map(spec => spec.taskId)].map(id => [id, []])),
      undelivered: new Map(),
      stopRequests: new Map(),
      reruns: new Map(),
      nextMessageSeq: 1,
      nextTaskSeq: plan.tasks.length + 1,
    };

    this.teams.set(team.teamId, team);
    this.parentIndex.set(parentTaskId, team.teamId);
    for (const member of team.members) this.memberIndex.set(member.taskId, team.teamId);
    this.emitChanged(team);
    return this.snapshot(team);
  }

  /** End a team: wakes every blocked waiter, drops the member index and keeps a snapshot. Idempotent. */
  dissolveTeam(teamId: string, status: Exclude<TeamStatus, 'active'>): TeamSnapshot | undefined {
    const team = this.teams.get(teamId);
    if (!team) return undefined;
    team.status = status;
    for (const member of team.members) {
      if (member.status === 'running') member.status = status === 'completed' ? 'finished' : 'stopped';
      this.settleStopRequest(team, member.taskId, member.status === 'finished' ? 'finished' : 'stopped');
      this.dropUnread(team, member);
      if (this.memberIndex.get(member.taskId) === teamId) {
        this.memberIndex.delete(member.taskId);
        this.wake(member.taskId, 'dissolved');
      }
    }
    if (this.parentIndex.get(team.parentTaskId) === teamId) this.parentIndex.delete(team.parentTaskId);
    this.teams.delete(teamId);
    team.mailboxes.clear();

    const snapshot = this.snapshot(team);
    this.recent.push(structuredClone(snapshot));
    if (this.recent.length > RECENT_TEAMS_KEPT) this.recent.splice(0, this.recent.length - RECENT_TEAMS_KEPT);
    this.notify('changed', team.teamId, team.parentTaskId);
    return snapshot;
  }

  /** Dissolve the active team a parent started, if any. */
  dissolveByParent(parentTaskId: string, status: Exclude<TeamStatus, 'active'>): TeamSnapshot | undefined {
    const teamId = this.parentIndex.get(parentTaskId);
    return teamId ? this.dissolveTeam(teamId, status) : undefined;
  }

  /** Dissolve every active team the given owner created. */
  dissolveOwnedBy(owner: object, status: Exclude<TeamStatus, 'active'> = 'cancelled'): void {
    for (const team of Array.from(this.teams.values())) {
      if (team.owner === owner) this.dissolveTeam(team.teamId, status);
    }
  }

  /**
   * Dissolve a team `parentTaskId` started and left behind, now that it delegates again. A team
   * it leads is not left behind (G9): the lead works beside it.
   */
  dissolveLeftoverTeamOf(parentTaskId: string): TeamSnapshot | undefined {
    const teamId = this.parentIndex.get(parentTaskId);
    const team = teamId ? this.teams.get(teamId) : undefined;
    if (!team || team.members.some(m => m.lead && m.status === 'running')) return undefined;
    return this.dissolveTeam(team.teamId, 'cancelled');
  }

  /** A member called attempt_completion and reported. */
  markMemberFinished(taskId: string, resultSummary?: string): void {
    this.retireMember(taskId, 'finished', resultSummary);
  }

  /** A member was stopped without finishing (it will not report). */
  markMemberStopped(taskId: string): void {
    this.retireMember(taskId, 'stopped');
  }

  // ── a finished member brought back (G-37) ────────────────────────────────

  setWaker(owner: object, waker: TeamWaker | undefined): void {
    if (waker) this.wakers.set(owner, waker);
    else this.wakers.delete(owner);
  }

  /** A member a message brought back could not be run again (G-37): it is finished again, as it was. */
  wakeFailed(taskId: string): void {
    const team = this.activeTeamOf(taskId);
    if (team?.reruns.has(taskId)) this.retireMember(taskId, 'finished', undefined, { couldNotRun: true });
  }

  /** Who brought this member back after it had finished, and with which message, while that run lasts (G-37). */
  rerunOf(taskId: string): { by: string; messageId: string } | undefined {
    const rerun = this.activeTeamOf(taskId)?.reruns.get(taskId);
    return rerun ? { ...rerun } : undefined;
  }

  /** A finished member that a message can bring back: never the lead. */
  private canWake(member: TeamMember): boolean {
    return member.status === 'finished' && !member.lead;
  }

  private retiredRecipientError(team: TeamState, member: TeamMember, waker: TeamWaker | undefined, from: 'member' | 'person'): string | undefined {
    if (member.status === 'stopped') return `"${member.name}" has already been stopped; it can no longer receive messages.`;
    const finished = from === 'person'
      ? `"${member.name}" has already finished`
      : `"${member.name}" has already finished and reported to ${this.reportsTo(team)}`;
    if (!waker) return `${finished}; it can no longer receive messages.`;
    return undefined;
  }

  private bringBack(team: TeamState, members: readonly TeamMember[], message: TeamMessage, waker: TeamWaker, skip: ReadonlySet<string>): void {
    for (const member of members) {
      team.reruns.set(member.taskId, { by: message.from, messageId: message.id });
      const told = team.members.filter(m => m.status === 'running' && !m.lead && !skip.has(m.taskId) && !members.includes(m));
      const cause = message.from === TEAM_PERSON_SENDER ? 'the user wrote to it' : `a message from "${message.from}" brought it back`;
      this.postMessage(team, TEAM_SYSTEM_SENDER, TEAM_BROADCAST_RECIPIENT,
        `"${member.name}" is working again: ${cause}. It can receive messages again, and reports again when it is done.`, told);
    }
    for (const member of members) {
      try {
        waker.wake({ teamId: team.teamId, parentTaskId: team.parentTaskId, taskId: member.taskId, name: member.name, by: message.from, messageId: message.id });
      } catch (error) {
        console.error(`[TeamRegistry] bringing back "${member.name}" threw:`, error);
        this.wakeFailed(member.taskId);
      }
    }
  }

  // ── a team with a lead (G9) ──────────────────────────────────────────────

  /** The task leads an active team: it started it in the background and works beside it. */
  leadsActiveTeam(taskId: string): boolean {
    const team = this.activeTeamOf(taskId);
    return team?.members.some(m => m.taskId === taskId && m.lead && m.status === 'running') ?? false;
  }

  /** What the team `leadTaskId` led left it when it ended, once. */
  takeEndedLeadTeam(leadTaskId: string): EndedLeadTeam | undefined {
    const ended = this.endedLeadTeams.get(leadTaskId);
    this.endedLeadTeams.delete(leadTaskId);
    return ended;
  }

  /**
   * The person writes to one member of the team `parentTaskId` started (G9): the message comes
   * from TEAM_PERSON_SENDER and reaches only that member. Not to the lead, nor to a member that
   * was stopped. A member that has finished runs again with it (G-37).
   */
  sendFromPerson(parentTaskId: string, to: string, text: string): TeamResult<{ message: TeamMessage; woken?: string[] }> {
    const teamId = this.parentIndex.get(parentTaskId);
    const team = teamId ? this.teams.get(teamId) : undefined;
    if (!team || team.status !== 'active') return { ok: false, error: 'This team has ended; its members can no longer receive messages.' };
    const body = typeof text === 'string' ? text.trim() : '';
    if (!body) return { ok: false, error: 'The message is empty.' };
    if (body.length > MAX_TEAM_MESSAGE_LENGTH) return { ok: false, error: `The message is ${body.length} characters; the limit is ${MAX_TEAM_MESSAGE_LENGTH}.` };
    const target = (typeof to === 'string' ? to : '').trim().toLowerCase().replace(/^@+/, '');
    const recipient = target ? this.findMemberByName(team, target) : undefined;
    if (!recipient) return { ok: false, error: `No member of this team is named "${to}".` };
    if (recipient.lead) return { ok: false, error: 'The lead is the chat that started this team: write to it there.' };
    const waker = team.owner ? this.wakers.get(team.owner) : undefined;
    if (recipient.status !== 'running') {
      const refused = this.retiredRecipientError(team, recipient, waker, 'person') ?? waker!.refuse([recipient], 'person');
      if (refused) return { ok: false, error: refused };
      recipient.status = 'running';
      const message = this.postMessage(team, TEAM_PERSON_SENDER, recipient.name, body, [recipient]);
      this.bringBack(team, [recipient], message, waker!, new Set());
      return { ok: true, message, woken: [recipient.name] };
    }
    return { ok: true, message: this.postMessage(team, TEAM_PERSON_SENDER, recipient.name, body, [recipient]) };
  }

  // ── a stop request from the lead (G-36) ──────────────────────────────────

  private planStop(fromTaskId: string, to: string, reason: string): TeamResult<{ team: TeamState; sender: TeamMember; body: string; recipient: TeamMember }> {
    const team = this.activeTeamOf(fromTaskId);
    if (!team) return { ok: false, error: 'You are not a member of an active agent team.' };
    const sender = team.members.find(m => m.taskId === fromTaskId)!;
    if (sender.status !== 'running') return { ok: false, error: `${retiredSelf(sender.status)}; you can no longer message the team.` };
    if (!sender.lead) {
      return {
        ok: false,
        error: team.members.some(m => m.lead)
          ? `Only the team's ${TEAM_LEAD_MEMBER} can ask a member to stop. If you think a teammate should stop, tell the ${TEAM_LEAD_MEMBER} why with team_message.`
          : "Only a team's lead can ask a member to stop, and this team has none. If you think a teammate should stop, say so in your attempt_completion result.",
      };
    }
    const body = typeof reason === 'string' ? reason.trim() : '';
    if (!body) return { ok: false, error: 'A stop request needs a reason: put it in message.' };
    if (body.length > MAX_TEAM_MESSAGE_LENGTH) return { ok: false, error: `The message is ${body.length} characters; the limit is ${MAX_TEAM_MESSAGE_LENGTH}.` };
    const rawTo = typeof to === 'string' ? to : '';
    const target = rawTo.trim().toLowerCase().replace(/^@+/, '');
    if (BROADCAST_ALIASES.has(target)) {
      return { ok: false, error: `A stop request goes to one member: name it in to. "${TEAM_BROADCAST_RECIPIENT}" is refused; ask each member you want stopped on its own.` };
    }
    const recipient = this.findMemberByName(team, target);
    if (!recipient) {
      const names = team.members.filter(m => m.taskId !== fromTaskId).map(m => (m.status === 'running' ? `"${m.name}"` : `"${m.name}" (${m.status})`));
      return { ok: false, error: `No member is named "${rawTo}". Members: ${names.join(', ')}.` };
    }
    if (recipient.taskId === fromTaskId) return { ok: false, error: 'You cannot ask yourself to stop.' };
    if (recipient.status !== 'running') {
      return { ok: false, error: `"${recipient.name}" has already ${recipient.status === 'finished' ? 'finished' : 'been stopped'}; there is nothing to stop.` };
    }
    const open = team.stopRequests.get(recipient.taskId);
    if (open) {
      return {
        ok: false,
        error: `You already asked "${recipient.name}" to stop (${open.messageId}) and it has not answered yet. It finishes or replies to you; if it does neither within ${Math.round(TEAM_STOP_ANSWER_MS / 60_000)} minutes of that request it is stopped.`,
      };
    }
    return { ok: true, team, sender, body, recipient };
  }

  /**
   * The team's lead asks one running member to stop. The request is a message like any other,
   * marked `stopRequest`; `onUnanswered` runs once if, TEAM_STOP_ANSWER_MS later, the member has
   * neither finished, been stopped, nor written to the lead.
   */
  requestStop(fromTaskId: string, to: string, reason: string, options: { onUnanswered?: (request: UnansweredStopRequest) => void; answerMs?: number } = {}): TeamResult<{ message: TeamMessage; recipients: string[] }> {
    const plan = this.planStop(fromTaskId, to, reason);
    if (!plan.ok) return plan;
    const { team, sender, body, recipient } = plan;
    const message = this.postMessage(team, sender.name, recipient.name, body, [recipient], { stopRequest: true });
    const request: TeamStopRequest = { messageId: message.id, reason: body, requestedAt: message.ts };
    const teamId = team.teamId;
    const timer = setTimeout(() => {
      const live = this.teams.get(teamId);
      const pending = live?.stopRequests.get(recipient.taskId);
      if (!live || !pending || pending.messageId !== request.messageId) return;
      this.settleStopRequest(live, recipient.taskId, 'unanswered');
      this.emitChanged(live);
      try {
        options.onUnanswered?.({ ...request, teamId, parentTaskId: live.parentTaskId, taskId: recipient.taskId, name: recipient.name });
      } catch { /* the caller's stop failing changes nothing here */ }
    }, options.answerMs ?? TEAM_STOP_ANSWER_MS);
    (timer as { unref?: () => void }).unref?.();
    team.stopRequests.set(recipient.taskId, { ...request, timer });
    return { ok: true, message, recipients: [recipient.name] };
  }

  /** The lead's stop request to this member that it has not answered yet (G-36), or undefined. */
  stopRequestFor(taskId: string): TeamStopRequest | undefined {
    const pending = this.activeTeamOf(taskId)?.stopRequests.get(taskId);
    return pending ? { messageId: pending.messageId, reason: pending.reason, requestedAt: pending.requestedAt } : undefined;
  }

  // ── lookups ──────────────────────────────────────────────────────────────

  /** The task's membership in an ACTIVE team, or undefined. */
  membershipOf(taskId: string): TeamMembership | undefined {
    const team = this.activeTeamOf(taskId);
    if (!team) return undefined;
    const self = team.members.find(m => m.taskId === taskId);
    if (!self) return undefined;
    return {
      teamId: team.teamId,
      parentTaskId: team.parentTaskId,
      self: { ...self },
      teammates: team.members.filter(m => m.taskId !== taskId).map(m => ({ ...m })),
    };
  }

  /** True while the task is a member of an active team (finished members included). */
  isTeamMember(taskId: string): boolean {
    return this.activeTeamOf(taskId) !== undefined;
  }

  /** True only while the task is a RUNNING member of an active team. */
  isRunningMember(taskId: string): boolean {
    const team = this.activeTeamOf(taskId);
    return team?.members.some(m => m.taskId === taskId && m.status === 'running') ?? false;
  }

  getTeam(teamId: string): TeamSnapshot | undefined {
    const team = this.teams.get(teamId);
    if (team) return this.snapshot(team);
    return this.findRecent(s => s.teamId === teamId);
  }

  /** The parent's active team, else the most recent team it started. */
  snapshotForParent(parentTaskId: string): TeamSnapshot | undefined {
    const teamId = this.parentIndex.get(parentTaskId);
    const team = teamId ? this.teams.get(teamId) : undefined;
    if (team) return this.snapshot(team);
    return this.findRecent(s => s.parentTaskId === parentTaskId);
  }

  /** The active team this task belongs to, else the most recent one it was in. */
  snapshotForMember(taskId: string): TeamSnapshot | undefined {
    const team = this.activeTeamOf(taskId);
    if (team) return this.snapshot(team);
    return this.findRecent(s => s.members.some(m => m.taskId === taskId));
  }

  activeTeams(): TeamSnapshot[] {
    return Array.from(this.teams.values()).map(t => this.snapshot(t));
  }

  // ── messaging ────────────────────────────────────────────────────────────

  private planMessage(fromTaskId: string, to: string, text: string): TeamResult<{ team: TeamState; sender: TeamMember; body: string; isBroadcast: boolean; recipients: TeamMember[]; waker: TeamWaker | undefined }> {
    const team = this.activeTeamOf(fromTaskId);
    if (!team) return { ok: false, error: 'You are not a member of an active agent team.' };
    const sender = team.members.find(m => m.taskId === fromTaskId)!;
    if (sender.status !== 'running') return { ok: false, error: `${retiredSelf(sender.status)}; you can no longer message the team.` };
    const body = typeof text === 'string' ? text.trim() : '';
    if (!body) return { ok: false, error: 'The message is empty.' };
    if (body.length > MAX_TEAM_MESSAGE_LENGTH) {
      return {
        ok: false,
        error: `The message is ${body.length} characters; the limit is ${MAX_TEAM_MESSAGE_LENGTH}. Send the essentials (the contract, the decision, the file) and put detail in a file teammates can read.`,
      };
    }
    const rawTo = typeof to === 'string' ? to : '';
    // Models address people the way people do: "@frontend", "Frontend", "all"
    const target = rawTo.trim().toLowerCase().replace(/^@+/, '');
    const isBroadcast = BROADCAST_ALIASES.has(target);
    const waker = team.owner ? this.wakers.get(team.owner) : undefined;
    let recipients: TeamMember[];
    if (isBroadcast) {
      recipients = team.members.filter(m => m.taskId !== fromTaskId && (m.status === 'running' || (waker !== undefined && this.canWake(m))));
      if (recipients.length === 0) {
        return {
          ok: false,
          error: waker
            ? 'No teammate can receive this: every other member was stopped, or finished in its own git worktree.'
            : 'Every teammate has already finished; nobody is left to receive this.',
        };
      }
    } else {
      const recipient = this.findMemberByName(team, target);
      if (!recipient) {
        const names = team.members.filter(m => m.taskId !== fromTaskId).map(m => (m.status === 'running' ? `"${m.name}"` : `"${m.name}" (${m.status})`));
        return { ok: false, error: `No teammate is named "${rawTo}". Teammates: ${names.join(', ')}, or "${TEAM_BROADCAST_RECIPIENT}" for everyone.` };
      }
      if (recipient.taskId === fromTaskId) return { ok: false, error: 'You cannot message yourself.' };
      if (recipient.status !== 'running') {
        const refused = this.retiredRecipientError(team, recipient, waker, 'member');
        if (refused) return { ok: false, error: refused };
      }
      recipients = [recipient];
    }
    const waking = recipients.filter(m => m.status !== 'running');
    if (waking.length > 0) {
      const refused = waker!.refuse(waking, 'member');
      if (refused) return { ok: false, error: refused };
    }
    return { ok: true, team, sender, body, isBroadcast, recipients, waker };
  }

  /** Whether a member's message (or the lead's stop request) would be sent, with nothing sent. */
  checkMessage(fromTaskId: string, to: string, text: string, options: { stop?: boolean } = {}): TeamResult<{ to: string; text: string; recipients: string[] }> {
    if (options.stop) {
      const plan = this.planStop(fromTaskId, to, text);
      return plan.ok ? { ok: true, to: plan.recipient.name, text: plan.body, recipients: [plan.recipient.name] } : plan;
    }
    const plan = this.planMessage(fromTaskId, to, text);
    return plan.ok
      ? { ok: true, to: plan.isBroadcast ? TEAM_BROADCAST_RECIPIENT : plan.recipients[0]!.name, text: plan.body, recipients: plan.recipients.map(m => m.name) }
      : plan;
  }

  /** Post a message from a member to one teammate by name, or to every other member with "all". */
  sendMessage(fromTaskId: string, to: string, text: string): TeamResult<{ message: TeamMessage; recipients: string[]; woken?: string[] }> {
    const plan = this.planMessage(fromTaskId, to, text);
    if (!plan.ok) return plan;
    const { team, sender, body, isBroadcast, recipients, waker } = plan;
    const waking = recipients.filter(m => m.status !== 'running');
    for (const member of waking) member.status = 'running';
    const message = this.postMessage(team, sender.name, isBroadcast ? TEAM_BROADCAST_RECIPIENT : recipients[0]!.name, body, recipients);
    // A member the lead asked to stop answered it (G-36): writing to the lead is the reply
    if (team.stopRequests.has(fromTaskId) && recipients.some(r => r.lead)) {
      this.settleStopRequest(team, fromTaskId, 'replied');
      this.emitChanged(team);
    }
    if (waking.length > 0) {
      this.bringBack(team, waking, message, waker!, new Set([fromTaskId]));
      return { ok: true, message, recipients: recipients.map(r => r.name), woken: waking.map(m => m.name) };
    }
    return { ok: true, message, recipients: recipients.map(r => r.name) };
  }

  /** Remove and return every message queued for this member, oldest first. */
  takeUnread(taskId: string): TeamMessage[] {
    const team = this.activeTeamOf(taskId);
    const box = team?.mailboxes.get(taskId);
    if (!team || !box || box.length === 0) return [];
    return box.splice(0, box.length).map(copyMessage);
  }

  unreadCount(taskId: string): number {
    return this.activeTeamOf(taskId)?.mailboxes.get(taskId)?.length ?? 0;
  }

  /** Put messages taken with takeUnread back at the FRONT of the member's mailbox (a delivery that failed). */
  requeueUnread(taskId: string, messages: TeamMessage[]): void {
    const team = messages.length === 0 ? undefined : this.activeTeamOf(taskId);
    if (!team || !this.isRunningMember(taskId)) return;
    const box = team.mailboxes.get(taskId) ?? [];
    const queued = new Set(box.map(m => m.id));
    const restored = messages.filter(m => !queued.has(m.id)).map(copyMessage);
    if (restored.length === 0) return;
    team.mailboxes.set(taskId, [...restored, ...box]);
    this.wake(taskId, 'message');
    this.emitChanged(team);
    this.notify('mail', team.teamId, [taskId]);
  }

  /**
   * Block until a message is queued for this member, the team dissolves, no running teammate is
   * left to write, the timeout passes or the signal aborts. Never drains. With `awaitFrom`
   * (member names), only mail that can be the answer ends the wait.
   */
  waitForMessage(taskId: string, options: { timeoutMs: number; signal?: AbortSignal; awaitFrom?: readonly string[] }): Promise<WaitOutcome> {
    if (options.signal?.aborted) return Promise.resolve('aborted');
    const awaitFrom = options.awaitFrom?.length ? new Set(options.awaitFrom) : undefined;
    const now = this.waitVerdict(taskId, awaitFrom);
    if (now) return Promise.resolve(now);
    const requestedMs = Number(options.timeoutMs);
    const timeoutMs = Number.isNaN(requestedMs) ? 0 : Math.min(Math.max(0, requestedMs), MAX_TIMER_MS);

    return new Promise<WaitOutcome>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const set = this.waiters.get(taskId) ?? new Set();
      this.waiters.set(taskId, set);
      const finish = (outcome: WaitOutcome) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        options.signal?.removeEventListener('abort', onAbort);
        set.delete(onWake);
        if (set.size === 0 && this.waiters.get(taskId) === set) this.waiters.delete(taskId);
        resolve(outcome);
      };
      const onAbort = () => finish('aborted');
      const onWake = (outcome: WaitOutcome) => {
        if (outcome !== 'message') {
          finish(outcome);
          return;
        }
        const verdict = this.waitVerdict(taskId, awaitFrom);
        if (verdict) finish(verdict);
      };
      set.add(onWake);
      options.signal?.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => finish('timeout'), timeoutMs);
    });
  }

  private waitVerdict(taskId: string, awaitFrom: ReadonlySet<string> | undefined): WaitOutcome | undefined {
    const team = this.activeTeamOf(taskId);
    if (!team) return 'dissolved';
    if (team.members.find(m => m.taskId === taskId)?.status !== 'running') return 'dissolved';
    const box = team.mailboxes.get(taskId) ?? [];
    if (!awaitFrom) {
      if (box.length > 0) return 'message';
      return team.members.some(m => m.taskId !== taskId && m.status === 'running') ? undefined : 'no_teammates';
    }
    // The person's own words always end the wait (G9)
    if (box.some(m => awaitFrom.has(m.from) || m.from === TEAM_PERSON_SENDER)) return 'message';
    // An awaited member that finished or was stopped will never answer: its notice is queued
    const awaited = team.members.filter(m => m.taskId !== taskId && awaitFrom.has(m.name));
    const gone = awaited.filter(m => m.status !== 'running');
    if (gone.length > 0 && box.length > 0) return 'message';
    return gone.length === awaited.length ? 'no_teammates' : undefined;
  }

  // ── shared task list ─────────────────────────────────────────────────────

  listTasks(taskId: string): TeamResult<{ tasks: TeamTask[] }> {
    const team = this.activeTeamOf(taskId);
    if (!team) return { ok: false, error: 'You are not a member of an active agent team.' };
    return { ok: true, tasks: team.tasks.map(copyTask) };
  }

  addTask(taskId: string, title: string, note?: string | null, blockedBy?: readonly string[] | null): TeamResult<{ task: TeamTask; tasks: TeamTask[] }> {
    const drafted = this.draftTask(taskId, title, note, blockedBy);
    return drafted.ok ? this.commitTask(taskId, drafted.task) : drafted;
  }

  /**
   * Judge an item a member wants to add, without adding it: the item exactly as `commitTask`
   * would add it. A TeamTaskCreated hook judges it in between (G9), so the id is taken here; an
   * item the hook refuses leaves a gap in the ids.
   */
  draftTask(taskId: string, title: string, note?: string | null, blockedBy?: readonly string[] | null): TeamResult<{ task: TeamTask }> {
    const resolved = this.runningMember(taskId);
    if (!resolved.ok) return resolved;
    const { team, member } = resolved;
    const cleanTitle = cleanTitleOf(title);
    if (!cleanTitle) return { ok: false, error: 'A team task needs a title.' };
    if (cleanTitle.length > MAX_TEAM_TASK_TITLE_LENGTH) return { ok: false, error: `Task titles are limited to ${MAX_TEAM_TASK_TITLE_LENGTH} characters.` };
    const noteResult = this.cleanNote(note);
    if (!noteResult.ok) return noteResult;
    if (team.tasks.length >= MAX_TEAM_TASKS) return { ok: false, error: `The team task list is full (${MAX_TEAM_TASKS} items).` };
    const blockers = this.resolveBlockers(team, blockedBy ?? []);
    if (!blockers.ok) return blockers;
    const now = Date.now();
    const task: TeamTask = {
      id: `T${team.nextTaskSeq++}`,
      title: cleanTitle,
      status: 'pending',
      createdBy: member.name,
      ...(noteResult.note !== undefined ? { note: noteResult.note } : {}),
      ...(blockers.ids.length > 0 ? { blockedBy: blockers.ids } : {}),
      createdAt: now,
      updatedAt: now,
    };
    return { ok: true, task };
  }

  /** Add an item `draftTask` drafted, judging again what can change meanwhile. */
  commitTask(taskId: string, draft: TeamTask): TeamResult<{ task: TeamTask; tasks: TeamTask[] }> {
    const resolved = this.runningMember(taskId);
    if (!resolved.ok) return resolved;
    const { team, member } = resolved;
    if (draft.createdBy !== member.name || team.tasks.some(t => t.id === draft.id)) return { ok: false, error: `${draft.id} could not be added; add it again.` };
    if (team.tasks.length >= MAX_TEAM_TASKS) return { ok: false, error: `The team task list is full (${MAX_TEAM_TASKS} items).` };
    const task = copyTask(draft);
    team.tasks.push(task);
    this.emitChanged(team);
    return { ok: true, task: copyTask(task), tasks: team.tasks.map(copyTask) };
  }

  /**
   * The list a team starts with, from the items the orchestrator planned (G9): T1, T2… in the
   * order given, pending, unclaimed, added by `createdBy`. Judges without changing anything.
   */
  planTasks(items: readonly TeamPlanItem[], createdBy: string = TEAM_LEAD_NAME): TeamResult<{ tasks: TeamTask[] }> {
    if (items.length > MAX_TEAM_TASKS) return { ok: false, error: `A team task list holds at most ${MAX_TEAM_TASKS} items (got ${items.length}).` };
    const now = Date.now();
    const plan: Pick<TeamState, 'tasks'> = { tasks: [] };
    for (const [index, item] of items.entries()) {
      const id = `T${index + 1}`;
      const title = cleanTitleOf(item?.title);
      if (!title) return { ok: false, error: `Planned item ${id} needs a title.` };
      if (title.length > MAX_TEAM_TASK_TITLE_LENGTH) return { ok: false, error: `Planned item ${id}: titles are limited to ${MAX_TEAM_TASK_TITLE_LENGTH} characters.` };
      const note = this.cleanNote(item.note);
      if (!note.ok) return { ok: false, error: `Planned item ${id}: ${note.error}` };
      plan.tasks.push({ id, title, status: 'pending', createdBy, ...(note.note !== undefined ? { note: note.note } : {}), createdAt: now, updatedAt: now });
    }
    for (const [index, item] of items.entries()) {
      const task = plan.tasks[index]!;
      const blockers = this.resolveBlockers(plan, item.blockedBy ?? [], task);
      if (!blockers.ok) return { ok: false, error: `Planned item ${task.id}: ${blockers.error}` };
      if (blockers.ids.length > 0) task.blockedBy = blockers.ids;
    }
    return { ok: true, tasks: plan.tasks };
  }

  /** Claim a task: it becomes this member's and moves to in_progress. */
  claimTask(taskId: string, teamTaskId: string): TeamResult<{ task: TeamTask; tasks: TeamTask[] }> {
    const resolved = this.runningMember(taskId);
    if (!resolved.ok) return resolved;
    const { team, member } = resolved;
    const task = this.findTask(team, teamTaskId);
    if (!task) return { ok: false, error: this.unknownTaskError(team, teamTaskId) };
    if (task.status === 'completed') return { ok: false, error: `${task.id} is already completed.` };
    if (task.owner && task.owner !== member.name) {
      const holder = team.members.find(m => m.name === task.owner);
      if (holder?.status === 'running') return { ok: false, error: `${task.id} is already claimed by "${task.owner}".` };
    }
    const waitingFor = this.openBlockers(team, task);
    if (waitingFor.length > 0) return { ok: false, error: this.blockedError(task, waitingFor, 'claimed') };
    task.owner = member.name;
    task.status = 'in_progress';
    task.updatedAt = Date.now();
    this.emitChanged(team);
    return { ok: true, task: copyTask(task), tasks: team.tasks.map(copyTask) };
  }

  /**
   * Update a task's status, note, title or the items it waits for. Only its owner may change a
   * claimed task. Completing an item tells the running teammates which items it unblocked.
   */
  updateTask(taskId: string, teamTaskId: string, changes: TeamTaskChanges): TeamResult<{ task: TeamTask; tasks: TeamTask[] }> {
    const plan = this.planUpdate(taskId, teamTaskId, changes);
    if (!plan.ok) return plan;
    const { team, member, task, next } = plan;
    const wasCompleted = task.status === 'completed';
    Object.assign(task, next);
    if (next.blockedBy === undefined) delete task.blockedBy;
    if (next.note === undefined) delete task.note;
    if (next.owner === undefined) delete task.owner;

    const unblocked = !wasCompleted && task.status === 'completed' ? this.unblockedBy(team, task) : [];
    const others = team.members.filter(m => m.status === 'running' && m.taskId !== member.taskId);
    if (unblocked.length > 0 && others.length > 0) {
      const items = unblocked.map(t => `${t.id} "${t.title}"${t.owner ? ` (${t.owner})` : ' (unclaimed)'}`);
      this.postMessage(team, TEAM_SYSTEM_SENDER, TEAM_BROADCAST_RECIPIENT,
        `${task.id} is completed, so ${items.length === 1 ? 'this item no longer waits for anything' : 'these items no longer wait for anything'}: ${items.join(', ')}.`, others);
    } else {
      this.emitChanged(team);
    }
    return { ok: true, task: copyTask(task), tasks: team.tasks.map(copyTask) };
  }

  /** Judge an update without making it: the item as `updateTask` would leave it, beside the item as it is. */
  previewUpdate(taskId: string, teamTaskId: string, changes: TeamTaskChanges): TeamResult<{ task: TeamTask; before: TeamTask }> {
    const plan = this.planUpdate(taskId, teamTaskId, changes);
    if (!plan.ok) return plan;
    const after = { ...copyTask(plan.task), ...plan.next };
    for (const key of ['blockedBy', 'note', 'owner'] as const) {
      if (plan.next[key] === undefined) delete after[key];
    }
    return { ok: true, task: copyTask(after), before: copyTask(plan.task) };
  }

  private planUpdate(taskId: string, teamTaskId: string, changes: TeamTaskChanges):
    | { ok: true; team: TeamState; member: TeamMember; task: TeamTask; next: Pick<TeamTask, 'title' | 'note' | 'status' | 'owner' | 'blockedBy' | 'updatedAt'> }
    | { ok: false; error: string } {
    const resolved = this.runningMember(taskId);
    if (!resolved.ok) return resolved;
    const { team, member } = resolved;
    const task = this.findTask(team, teamTaskId);
    if (!task) return { ok: false, error: this.unknownTaskError(team, teamTaskId) };
    if (task.owner && task.owner !== member.name) {
      const holder = team.members.find(m => m.name === task.owner);
      if (holder?.status === 'running') return { ok: false, error: `${task.id} is claimed by "${task.owner}"; only its owner can update it. Message them instead.` };
    }
    // "" and whitespace mean "not given" for every field
    const rawStatus = typeof changes.status === 'string' ? changes.status.trim() : '';
    const noteGiven = typeof changes.note === 'string' && changes.note.trim() !== '';
    const cleanTitle = cleanTitleOf(changes.title);
    const blockersGiven = Array.isArray(changes.blockedBy);
    if (!rawStatus && !noteGiven && !cleanTitle && !blockersGiven) return { ok: false, error: 'Nothing to update: pass a status, a note, a title or blocked_by.' };
    const status = rawStatus ? (rawStatus.toLowerCase().replace(/[\s-]+/g, '_') as TeamTaskStatus) : undefined;
    if (status !== undefined && !TEAM_TASK_STATUSES.includes(status)) return { ok: false, error: `Unknown status "${rawStatus}". Use pending, in_progress or completed.` };
    const noteResult = this.cleanNote(noteGiven ? changes.note : undefined);
    if (!noteResult.ok) return noteResult;
    if (cleanTitle.length > MAX_TEAM_TASK_TITLE_LENGTH) return { ok: false, error: `Task titles are limited to ${MAX_TEAM_TASK_TITLE_LENGTH} characters.` };
    let blockedBy = task.blockedBy;
    if (blockersGiven) {
      const blockers = this.resolveBlockers(team, changes.blockedBy ?? [], task);
      if (!blockers.ok) return blockers;
      blockedBy = blockers.ids.length > 0 ? blockers.ids : undefined;
    }
    if (status === 'in_progress' || status === 'completed') {
      const waitingFor = this.openBlockers(team, { ...task, blockedBy });
      if (waitingFor.length > 0) return { ok: false, error: this.blockedError(task, waitingFor, status === 'completed' ? 'completed' : 'started') };
    }
    return {
      ok: true,
      team,
      member,
      task,
      next: {
        title: cleanTitle || task.title,
        note: noteResult.note !== undefined ? noteResult.note : task.note,
        status: status ?? task.status,
        owner: status === undefined ? task.owner : status === 'pending' ? undefined : member.name,
        blockedBy: blockedBy ? [...blockedBy] : undefined,
        updatedAt: Date.now(),
      },
    };
  }

  private openBlockers(team: Pick<TeamState, 'tasks'>, task: Pick<TeamTask, 'blockedBy'>): TeamTask[] {
    return (task.blockedBy ?? [])
      .map(id => team.tasks.find(t => t.id === id))
      .filter((t): t is TeamTask => t !== undefined && t.status !== 'completed');
  }

  private unblockedBy(team: TeamState, completed: TeamTask): TeamTask[] {
    return team.tasks.filter(t => t.id !== completed.id && t.status !== 'completed' && (t.blockedBy ?? []).includes(completed.id) && this.openBlockers(team, t).length === 0);
  }

  private blockedError(task: TeamTask, waitingFor: TeamTask[], verb: 'claimed' | 'started' | 'completed'): string {
    const list = waitingFor.map(t => `${t.id} (${teamTaskStatusWord(t.status)})`).join(', ');
    return `${task.id} cannot be ${verb} yet: it waits for ${list}. Work on an item that waits for nothing, or wait for a teammate to complete ${waitingFor.length === 1 ? 'it' : 'them'}: you are told when ${task.id} no longer waits.`;
  }

  private resolveBlockers(team: Pick<TeamState, 'tasks'>, given: readonly string[], forTask?: TeamTask): { ok: true; ids: string[] } | { ok: false; error: string } {
    const ids: string[] = [];
    for (const raw of given) {
      if (typeof raw !== 'string' || raw.trim() === '') continue;
      const blocker = this.findTask(team, raw);
      if (!blocker) {
        return { ok: false, error: `blocked_by names "${raw.trim()}", which is not a team task. Existing ids: ${team.tasks.length > 0 ? team.tasks.map(t => t.id).join(', ') : 'none'}.` };
      }
      if (forTask && blocker.id === forTask.id) return { ok: false, error: `${forTask.id} cannot wait for itself.` };
      if (!ids.includes(blocker.id)) ids.push(blocker.id);
    }
    if (ids.length > MAX_TEAM_TASK_BLOCKERS) return { ok: false, error: `An item can wait for at most ${MAX_TEAM_TASK_BLOCKERS} others.` };
    if (forTask) {
      for (const id of ids) {
        const path = this.waitPath(team, id, forTask.id);
        if (path) {
          return { ok: false, error: `${forTask.id} cannot wait for ${id}: ${[...path, forTask.id].join(' waits for ')}, so ${path.length === 1 ? 'neither' : 'none of them'} could ever start.` };
        }
      }
    }
    return { ok: true, ids };
  }

  private waitPath(team: Pick<TeamState, 'tasks'>, from: string, to: string): string[] | undefined {
    const seen = new Set<string>();
    const walk = (id: string): string[] | undefined => {
      if (seen.has(id)) return undefined;
      seen.add(id);
      const task = team.tasks.find(t => t.id === id);
      for (const next of task?.blockedBy ?? []) {
        if (next === to) return [id];
        const rest = walk(next);
        if (rest) return [id, ...rest];
      }
      return undefined;
    };
    return walk(from);
  }

  // ── internals ────────────────────────────────────────────────────────────

  private activeTeamOf(taskId: string): TeamState | undefined {
    const teamId = this.memberIndex.get(taskId);
    const team = teamId ? this.teams.get(teamId) : undefined;
    return team?.status === 'active' ? team : undefined;
  }

  private runningMember(taskId: string): { ok: true; team: TeamState; member: TeamMember } | { ok: false; error: string } {
    const team = this.activeTeamOf(taskId);
    if (!team) return { ok: false, error: 'You are not a member of an active agent team.' };
    const member = team.members.find(m => m.taskId === taskId)!;
    if (member.status !== 'running') return { ok: false, error: `${retiredSelf(member.status)}; you can no longer change the team task list.` };
    return { ok: true, team, member };
  }

  /** Accepts "T3", "t3", " T3 ", "#3" and "3" for the item with id "T3". */
  private findTask(team: Pick<TeamState, 'tasks'>, teamTaskId: string): TeamTask | undefined {
    const wanted = (typeof teamTaskId === 'string' ? teamTaskId : '').trim().toUpperCase().replace(/^#/, '');
    if (!wanted) return undefined;
    const normalized = /^\d+$/.test(wanted) ? `T${wanted}` : wanted;
    return team.tasks.find(t => t.id === normalized);
  }

  private unknownTaskError(team: TeamState, teamTaskId: string): string {
    const given = typeof teamTaskId === 'string' ? teamTaskId.trim() : '';
    if (!given) {
      return team.tasks.length === 0
        ? 'Pass the id of a team task (e.g. T1); the team task list is empty.'
        : `Pass the id of a team task. Existing ids: ${team.tasks.map(t => t.id).join(', ')}.`;
    }
    if (team.tasks.length === 0) return `There is no team task "${given}": the team task list is empty.`;
    return `There is no team task "${given}". Existing ids: ${team.tasks.map(t => t.id).join(', ')}.`;
  }

  private cleanNote(note: string | null | undefined): { ok: true; note?: string } | { ok: false; error: string } {
    if (typeof note !== 'string') return { ok: true, note: undefined };
    const clean = note.trim();
    if (clean.length > MAX_TEAM_TASK_NOTE_LENGTH) return { ok: false, error: `Notes are limited to ${MAX_TEAM_TASK_NOTE_LENGTH} characters.` };
    return { ok: true, note: clean || undefined };
  }

  private postMessage(team: TeamState, from: string, to: string, text: string, recipients: TeamMember[], marks: Pick<TeamMessage, 'stopRequest'> = {}): TeamMessage {
    const message: TeamMessage = {
      id: `M${team.nextMessageSeq++}`,
      ts: Date.now(),
      from,
      to,
      text,
      ...(marks.stopRequest === true ? { stopRequest: true as const } : {}),
    };
    team.messages.push(message);
    if (team.messages.length > MAX_TEAM_MESSAGE_LOG) team.messages.splice(0, team.messages.length - MAX_TEAM_MESSAGE_LOG);
    for (const recipient of recipients) {
      team.mailboxes.get(recipient.taskId)?.push(message);
      this.wake(recipient.taskId, 'message');
    }
    this.notify('message', team.teamId, copyMessage(message));
    this.emitChanged(team);
    if (recipients.length > 0) this.notify('mail', team.teamId, recipients.map(r => r.taskId));
    return copyMessage(message);
  }

  private retireMember(taskId: string, status: 'finished' | 'stopped', resultSummary?: string, options: { couldNotRun?: boolean } = {}): void {
    const team = this.activeTeamOf(taskId);
    if (!team) return;
    const member = team.members.find(m => m.taskId === taskId);
    if (!member || member.status !== 'running') return;
    // The lead ends its team (G9); the others keep working as plain background sub-agents
    if (member.lead) {
      member.status = status;
      this.dissolveTeam(team.teamId, 'cancelled');
      return;
    }
    member.status = status;
    this.settleStopRequest(team, taskId, status);
    team.reruns.delete(taskId);
    const summary = summaryOf(resultSummary);
    if (summary) member.resultSummary = summary;
    const dropped = this.dropUnread(team, member);
    this.wake(taskId, 'dissolved');

    const released: string[] = [];
    const now = Date.now();
    for (const task of team.tasks) {
      if (task.owner === member.name && task.status === 'in_progress') {
        task.status = 'pending';
        task.owner = undefined;
        const marker = task.note ? ` (released: ${member.name} ${status})` : `Released: ${member.name} ${status}`;
        const kept = (task.note ?? '').slice(0, Math.max(0, MAX_TEAM_TASK_NOTE_LENGTH - marker.length));
        task.note = `${kept}${marker}`;
        task.updatedAt = now;
        released.push(task.id);
      }
    }

    const running = team.members.filter(m => m.status === 'running');
    // A lead hears of it from the member's own result (G9), not from a notice as well
    const told = running.filter(m => !m.lead);
    if (told.length > 0 || options.couldNotRun) {
      const parts = [
        options.couldNotRun
          ? `"${member.name}" could not run again, so it stays finished; messages to it were not acted on.`
          : status === 'stopped'
            ? `"${member.name}" was stopped; it can no longer receive messages.`
            : this.wakers.has(team.owner ?? {}) && this.canWake(member)
              ? `"${member.name}" has finished and reported to ${this.reportsTo(team)}. A message to it brings it back to work, so write to it only when its part must change.`
              : `"${member.name}" has finished and reported to ${this.reportsTo(team)}; it can no longer receive messages.`,
      ];
      if (member.resultSummary && !options.couldNotRun) {
        const gist = member.resultSummary.length > 600 ? `${member.resultSummary.slice(0, 599)}…` : member.resultSummary;
        parts.push(`Its summary: ${gist}`);
      }
      if (released.length > 0) parts.push(`Released its unfinished team tasks back to pending: ${released.join(', ')}.`);
      this.postMessage(team, TEAM_SYSTEM_SENDER, TEAM_BROADCAST_RECIPIENT, parts.join(' '), told);
    } else {
      this.emitChanged(team);
    }

    if (running.length > 0) {
      for (const sender of running) {
        const ids = dropped.filter(m => m.from === sender.name).map(m => m.id);
        if (ids.length === 0) continue;
        const one = ids.length === 1;
        this.postMessage(team, TEAM_SYSTEM_SENDER, sender.name,
          `${one ? `Your message ${ids[0]} was` : `Your messages ${ids.join(', ')} were`} NOT delivered to "${member.name}": it ${options.couldNotRun ? 'could not run again to read' : status === 'finished' ? 'finished before reading' : 'was stopped before reading'} ${one ? 'it' : 'them'}, so nothing in ${one ? 'it' : 'them'} was acted on.`,
          [sender]);
      }
    }

    // A team with a lead ends when nobody but the lead is left working (G9)
    const lead = team.members.find(m => m.lead && m.status === 'running');
    if (lead && !team.members.some(m => !m.lead && m.status === 'running')) this.endLeadTeam(team, lead);
    else if (lead) this.wake(lead.taskId, 'message');
  }

  private endLeadTeam(team: TeamState, lead: TeamMember): void {
    const box = team.mailboxes.get(lead.taskId) ?? [];
    const unread = box.splice(0, box.length).filter(m => m.from !== TEAM_SYSTEM_SENDER || m.to === lead.name).map(plainMessage);
    const ended = this.dissolveTeam(team.teamId, 'completed');
    if (ended) this.endedLeadTeams.set(lead.taskId, { team: ended, unread });
  }

  private settleStopRequest(team: TeamState, taskId: string, outcome: TeamStopOutcome): void {
    const pending = team.stopRequests.get(taskId);
    if (!pending) return;
    clearTimeout(pending.timer);
    team.stopRequests.delete(taskId);
    const logged = team.messages.find(m => m.id === pending.messageId);
    if (logged) logged.stopOutcome = outcome;
  }

  private reportsTo(team: Pick<TeamState, 'members'>): string {
    return team.members.some(m => m.lead) ? `the ${TEAM_LEAD_MEMBER}` : 'the orchestrator';
  }

  private dropUnread(team: TeamState, member: TeamMember): TeamMessage[] {
    const box = team.mailboxes.get(member.taskId) ?? [];
    const dropped = box.filter(m => m.from !== TEAM_SYSTEM_SENDER);
    for (const message of dropped) {
      const missedBy = team.undelivered.get(message.id) ?? [];
      if (!missedBy.includes(member.name)) missedBy.push(member.name);
      team.undelivered.set(message.id, missedBy);
    }
    team.mailboxes.set(member.taskId, []);
    return dropped;
  }

  private wake(taskId: string, outcome: WaitOutcome): void {
    const set = this.waiters.get(taskId);
    if (!set) return;
    for (const resolve of Array.from(set)) resolve(outcome);
  }

  private findRecent(predicate: (s: TeamSnapshot) => boolean): TeamSnapshot | undefined {
    for (let i = this.recent.length - 1; i >= 0; i--) {
      if (predicate(this.recent[i]!)) return structuredClone(this.recent[i]!);
    }
    return undefined;
  }

  private snapshot(team: TeamState): TeamSnapshot {
    return {
      teamId: team.teamId,
      parentTaskId: team.parentTaskId,
      status: team.status,
      createdAt: team.createdAt,
      members: team.members.map(m => ({ ...m })),
      tasks: team.tasks.map(copyTask),
      messages: team.messages.map((m) => {
        const missedBy = team.undelivered.get(m.id);
        return missedBy ? { ...copyMessage(m), undeliveredTo: [...missedBy] } : copyMessage(m);
      }),
    };
  }

  /** Match a recipient: the exact (lower-cased) name first, then its kebab-case form. */
  private findMemberByName(team: TeamState, target: string): TeamMember | undefined {
    const exact = team.members.find(m => m.name === target);
    if (exact) return exact;
    const kebab = target.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, MAX_MEMBER_NAME_LENGTH).replace(/-+$/g, '');
    return kebab ? team.members.find(m => m.name === kebab) : undefined;
  }

  private emitChanged(team: TeamState): void {
    this.notify('changed', team.teamId, team.parentTaskId);
  }

  /** Emit, isolating each listener: every emit announces a change already made. */
  private notify<K extends keyof TeamRegistryEvents>(event: K, ...args: TeamRegistryEvents[K]): void {
    const list = this.listeners[event] as Array<{ listener: Listener<K>; once: boolean }>;
    for (const entry of [...list]) {
      if (entry.once) {
        const index = list.indexOf(entry);
        if (index >= 0) list.splice(index, 1);
      }
      try {
        entry.listener(...args);
      } catch (error) {
        console.error(`[TeamRegistry] a "${event}" listener threw:`, error);
      }
    }
  }
}

/** The window's one registry. Teams are keyed by globally unique ids. */
export const teamRegistry = new TeamRegistry();

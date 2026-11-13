/**
 * Agent Teams (Coding Agent `packages/types/src/agent-teams.ts`): the siblings ONE
 * `new_parallel_tasks(team: true)` call started, with their mailboxes and one shared task list.
 *
 * Browser-safe: no Node dependencies.
 */

/** The recipient that addresses every teammate. */
export const TEAM_BROADCAST_RECIPIENT = 'all';
/** The member name of the chat that started a team in the background and leads it (G9). */
export const TEAM_LEAD_MEMBER = 'lead';
/** Who wrote a message the person typed to a member (G9). */
export const TEAM_PERSON_SENDER = 'user';

export type TeamMemberStatus = 'running' | 'finished' | 'stopped';

export interface TeamMember {
  /** The member's session id. */
  taskId: string;
  name: string;
  mode: string;
  /** First line of its assignment, as its teammates see it. */
  brief: string;
  status: TeamMemberStatus;
  /** Its completion summary, once it finished. */
  resultSummary?: string;
  /** The chat that started the team in the background and works beside it (G9). */
  lead?: boolean;
}

export type TeamTaskStatus = 'pending' | 'in_progress' | 'completed';

export interface TeamTask {
  /** "T1", "T2"… */
  id: string;
  title: string;
  status: TeamTaskStatus;
  owner?: string;
  createdBy: string;
  note?: string;
  /** Ids of the items it waits for (G9). */
  blockedBy?: string[];
  createdAt: number;
  updatedAt: number;
}

export type TeamStopOutcome = 'finished' | 'replied' | 'unanswered' | 'stopped';

export interface TeamMessage {
  /** "M1", "M2"… */
  id: string;
  ts: number;
  from: string;
  to: string;
  text: string;
  /** Recipients that ended with it unread (snapshots only). */
  undeliveredTo?: string[];
  /** The lead's request to the member to stop (G-36). */
  stopRequest?: true;
  stopOutcome?: TeamStopOutcome;
}

export type TeamStatus = 'active' | 'completed' | 'cancelled';

export interface TeamSnapshot {
  teamId: string;
  parentTaskId: string;
  status: TeamStatus;
  createdAt: number;
  members: TeamMember[];
  tasks: TeamTask[];
  messages: TeamMessage[];
}

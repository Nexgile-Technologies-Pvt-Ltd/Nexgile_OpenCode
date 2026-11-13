/**
 * When a session is offered `team_message` and `team_tasks` (Coding Agent `teamToolsEnabled`).
 *
 * The Coding Agent builds a task's tools for every request, so a chat that starts a team in the
 * background has them from its next step on. Here a session's tool list changes only at its next
 * turn, so they are offered also to a chat whose mode can start a team (it offers
 * `new_parallel_tasks`): a lead then has them in the turn it starts its team in. Their handlers
 * check membership at every call.
 */

import { isToolOfferedInMode } from '../tool-groups.ts';
import type { ModeConfig } from '../types.ts';
import { teamRegistry } from './team-registry.ts';

export function teamToolsOffered(sessionId: string | undefined, mode: ModeConfig | undefined): boolean {
  if (!sessionId) return false;
  if (teamRegistry.isRunningMember(sessionId)) return true;
  return !!mode && isToolOfferedInMode(mode, 'mcp__session__new_parallel_tasks');
}

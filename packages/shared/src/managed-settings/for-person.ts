/** What the pages of a person show of the managed settings: with the sets of rules that hold for that person's own work in the workspace (CTL-6). */
import type { RuleKind } from '@nexgile/platform-client';
import { rulesOfWork, withRules } from '../rule-sets/in-force.ts';
import type { ManagedSettingKey, ManagedSettingsState } from './types.ts';

const SAID_BY = { allowedModels: 'models', allowedMcpServers: 'sources', highestPermissionMode: 'mode' } as const satisfies Partial<Record<ManagedSettingKey, RuleKind>>;

/** The state itself where no set of rules says anything of it. */
export function managedStateFor(state: ManagedSettingsState, from: readonly string[]): ManagedSettingsState {
  const held = rulesOfWork(from);
  if (!held) return state;
  const settings = withRules(state.settings, held.rules);
  if (settings === state.settings) return state;
  const origins = { ...state.origins };
  for (const [key, kind] of Object.entries(SAID_BY) as Array<[keyof typeof SAID_BY, RuleKind]>) {
    const names = held.saidBy[kind];
    if (names?.length) origins[key] = [...(state.origins[key] ? [state.origins[key]] : []), ...names].join(', ');
  }
  return { ...state, active: true, settings, origins };
}

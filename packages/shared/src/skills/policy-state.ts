/**
 * The skills policy in force (SKL-04, #181): the managed setting `skillsPolicy`
 * (#79), read fresh on every call, so a policy the organisation pushes applies
 * to the next skill list, preview or install without a restart.
 *
 * Reads the managed settings through `managed-settings/runtime.ts`, so this
 * module stays free of Node imports; in the main process the loader is the
 * provider.
 */

import { getRuntimeManagedSettings } from '../managed-settings/runtime.ts';
import {
  evaluateSkillsPolicy,
  skillsPolicyStateOf,
  type SkillsPolicyDecision,
  type SkillsPolicyState,
} from './skills-policy.ts';

export function currentSkillsPolicyState(location?: string): SkillsPolicyState {
  return skillsPolicyStateOf(getRuntimeManagedSettings().skillsPolicy, location);
}

export function currentSkillsPolicy(): SkillsPolicyDecision {
  return evaluateSkillsPolicy(currentSkillsPolicyState());
}

/** Changes whenever the policy does (the skill list cache keys on it) */
export function skillsPolicyFingerprint(): string {
  const value = getRuntimeManagedSettings().skillsPolicy;
  return value ? JSON.stringify(value) : '';
}

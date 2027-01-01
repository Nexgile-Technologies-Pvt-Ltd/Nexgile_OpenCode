import { homedir } from 'os';
import { join } from 'path';
import type { Message, SkillProposalCard } from '@nexgile/core/types';
import { isFolderTrusted } from '../../config/trusted-folders.ts';
import { getSkillSuggestionsEnabled } from '../../config/storage/preferences.ts';
import { currentSkillsPolicy } from '../policy-state.ts';
import type { SkillsPolicyDecision } from '../skills-policy.ts';
import { loadAllSkills } from '../storage.ts';
import type { LoadedSkill } from '../types.ts';
import {
  composeNewDraft,
  composeUpdatedDraft,
  draftDescription,
  draftProblem,
  isValidSkillName,
  scrubPaths,
  sha256,
  type PathScrub,
} from './draft.ts';
import { buildSkillProposalEvidence, countToolCalls, latestRequest, loadedSkillNames, type LoadedSkillEvidence } from './evidence.ts';
import { logReason, parseSkillJudgement, type SkillJudgement } from './judgement.ts';
import { SKILL_PROPOSAL_ANSWER_NOW, SKILL_PROPOSAL_PROMPT, answerAgainPrompt } from './prompt.ts';
import { SkillProposalLedger, newProposalId } from './store.ts';
import { SKILL_PROPOSAL_LIMITS, isSkillSuggestionsOn, type SkillProposalScope } from './types.ts';
import { readProjectText } from '../../agent/core/project-files.ts';

/**
 * Suggest skills from my work (SKL-08, after the Coding Agent's SkillProposalService):
 * after a completed task, one short model call asks whether the task carried out a
 * reusable procedure; when it did, the person gets a draft SKILL.md to review (a new
 * skill, or a change to one the task loaded), and nothing is written to a skill folder
 * until they press Save.
 *
 * The rules this file holds:
 * 1. THE DECISION NOT TO RUN COMES FIRST. The setting off, a session that already had its
 *    suggestion, a request of fewer than 4 tool calls, a folder that had 3 suggestions in
 *    the last 24 hours: no model call at all. At most one suggestion per session.
 * 2. THE MODEL PROPOSES, THIS CODE DISPOSES. The answer is JSON checked here: the name
 *    (/create-skill's rules), the skills policy (SKL-04), organisation skills (SKL-06),
 *    dismissals, the draft's front matter, secrets and personal paths. Session text
 *    reaches the model fenced as evidence.
 * 3. EVERY JUDGEMENT IS ONE LOG LINE: `none (<reason>)` or `<name> (new|update)`.
 * 4. IT NEVER WRITES A SKILL. Only `saveSkillProposal` does, on the person's Save.
 */

/** Skills Save may write into (a plugin's, a built-in's and an organisation's are not ours). */
const EDITABLE_SOURCES: ReadonlySet<string> = new Set(['global', 'workspace', 'project']);

export interface SkillProposalJudgeInput {
  /** The session's messages, the completed request last. */
  messages: readonly Message[];
  workspaceRoot: string;
  /** The session's working folder: "this folder" for Save. */
  folder?: string;
  /** The folder the daily cap and dismissals count in (the working folder, else the workspace). */
  countedIn: string;
  /** One request to the model: its answer's text. */
  ask(request: { systemPrompt: string; prompt: string }): Promise<string>;
  ledger?: SkillProposalLedger;
  now?: () => number;
  home?: string;
  platform?: NodeJS.Platform;
  /** The setting (`skillSuggestionsEnabled`), read at call time. */
  settingOn?: () => boolean;
  policy?: SkillsPolicyDecision;
  /** The skills the session is offered (defaults to `loadAllSkills`). */
  skills?: readonly LoadedSkill[];
}

export type SkillProposalOutcome = { card: SkillProposalCard } | { reason: string };

/** Whether the session already has a suggestion card: one per session. */
export function hasSkillProposal(messages: readonly Message[]): boolean {
  return messages.some(message => !!message.skillProposal);
}

/** Why there is no judgement at all for this request, before anything is read: undefined when there is one. */
export function skillProposalSkipReason(messages: readonly Message[], settingOn: () => boolean = () => isSkillSuggestionsOn(getSkillSuggestionsEnabled())): string | undefined {
  if (!settingOn()) return 'Suggest skills from my work is off';
  if (hasSkillProposal(messages)) return 'this session already had its suggestion';
  const toolCalls = countToolCalls(latestRequest(messages));
  if (toolCalls < SKILL_PROPOSAL_LIMITS.MIN_TOOL_CALLS) {
    return `the task made ${toolCalls} tool call${toolCalls === 1 ? '' : 's'}, fewer than ${SKILL_PROPOSAL_LIMITS.MIN_TOOL_CALLS}`;
  }
  return undefined;
}

function clipError(error: unknown): string {
  return logReason(error instanceof Error ? error.message : String(error)).slice(0, 240);
}

/**
 * Judge one completed task. Never throws: resolves to the card to show, or why there is
 * none. A card returned has been counted against the folder's daily cap.
 */
export async function judgeSkillProposal(input: SkillProposalJudgeInput): Promise<SkillProposalOutcome> {
  try {
    return await judge(input);
  } catch (error) {
    return { reason: `it failed: ${clipError(error)}` };
  }
}

async function judge(input: SkillProposalJudgeInput): Promise<SkillProposalOutcome> {
  const settingOn = input.settingOn ?? (() => isSkillSuggestionsOn(getSkillSuggestionsEnabled()));
  const skipped = skillProposalSkipReason(input.messages, settingOn);
  if (skipped) return { reason: skipped };

  const ledger = input.ledger ?? new SkillProposalLedger();
  const capped = await capReached(ledger, input.countedIn);
  if (capped) return { reason: capped };

  const policy = input.policy ?? currentSkillsPolicy();
  // Project skills come from a trusted folder only, and only while the policy loads them
  const folder = input.folder && isFolderTrusted(input.folder) && policy.allowProjectSkills ? input.folder : undefined;
  const skills = input.skills ?? loadAllSkills(input.workspaceRoot, folder);
  const names = loadedSkillNames(input.messages, new Set(skills.map(skill => skill.slug)));
  const loaded: LoadedSkillEvidence[] = names.slice(0, 3).flatMap(name => {
    const skill = skills.find(s => s.slug === name);
    return skill ? [{ name, description: skill.metadata.description, body: skill.content }] : [];
  });
  const scrub: PathScrub = { workspace: input.folder, home: input.home ?? homedir(), platform: input.platform };
  const evidence = buildSkillProposalEvidence({
    messages: input.messages,
    loaded,
    available: skills.filter(skill => !names.includes(skill.slug)).map(skill => ({ name: skill.slug, description: skill.metadata.description })),
    scrub,
  });

  // One call; a second only when the first proposed a skill and left out its name or body
  const ask = async (previous?: string): Promise<{ raw: string } | { failed: string }> => {
    try {
      const prompt = previous === undefined ? `${evidence}\n\n${SKILL_PROPOSAL_ANSWER_NOW}` : answerAgainPrompt(evidence, previous);
      return { raw: await input.ask({ systemPrompt: SKILL_PROPOSAL_PROMPT, prompt }) };
    } catch (error) {
      return { failed: `the model call failed: ${clipError(error)}` };
    }
  };
  const first = await ask();
  if ('failed' in first) return { reason: first.failed };
  let judgement = parseSkillJudgement(first.raw);
  if (judgement.proposal === 'none' && judgement.incomplete) {
    const second = await ask(first.raw);
    if ('failed' in second) return { reason: second.failed };
    judgement = parseSkillJudgement(second.raw);
  }
  if (judgement.proposal === 'none') return { reason: logReason(judgement.reason) };

  const vetted = await vet(judgement, { ...input, folder }, skills, names, scrub, ledger, policy);
  if ('reason' in vetted) return vetted;

  // Judgements may run side by side: the cap is read again just before one is shown
  const cappedNow = await capReached(ledger, input.countedIn);
  if (cappedNow) return { reason: cappedNow };
  await ledger.recordShown(input.countedIn).catch(() => {});
  return vetted;
}

async function capReached(ledger: SkillProposalLedger, folder: string): Promise<string | undefined> {
  const shown = await ledger.shownInLastDay(folder);
  return shown >= SKILL_PROPOSAL_LIMITS.PER_DAY
    ? `${shown} suggestions were already shown for this folder in the last 24 hours`
    : undefined;
}

/** The model's proposal, checked: a card to show, or why not. */
async function vet(
  judgement: Extract<SkillJudgement, { name: string }>,
  input: SkillProposalJudgeInput,
  skills: readonly LoadedSkill[],
  loadedNames: readonly string[],
  scrub: PathScrub,
  ledger: SkillProposalLedger,
  policy: SkillsPolicyDecision,
): Promise<SkillProposalOutcome> {
  const name = judgement.name.trim();
  if (!isValidSkillName(name)) return { reason: `the proposed name '${logReason(name)}' is not a valid skill name` };
  if (policy.failedClosed) return { reason: `the skills policy (${policy.failedClosed.file}) could not be used, so no skill can be created` };
  if (!policy.installAllowed) return { reason: 'the skills policy allows no new skills' };
  if (policy.isForbidden(name)) return { reason: `'${name}' is forbidden by the skills policy` };

  const dismissedAt = await ledger.dismissedAt(input.countedIn, name);
  if (dismissedAt !== undefined) {
    return { reason: `'${name}' was dismissed on ${new Date(dismissedAt).toISOString().slice(0, 10)}; not suggested again for 30 days` };
  }

  const winner = skills.find(skill => skill.slug === name);
  if (winner?.source === 'org') return { reason: `'${name}' is an organisation skill` };
  const existing = winner && EDITABLE_SOURCES.has(winner.source) ? winner : undefined;
  if (judgement.proposal === 'update' && !loadedNames.includes(name)) return { reason: `an update to '${name}', a skill the task did not load` };
  if (judgement.proposal === 'update' && !existing) return { reason: `'${name}' is not a skill Nexgile can change (a plugin's, a built-in or missing)` };

  const body = scrubPaths(judgement.body, scrub);
  const description = scrubPaths(judgement.description, scrub);
  const base = {
    id: newProposalId(),
    name,
    ...(input.folder ? { folder: input.folder } : {}),
    createdAt: (input.now ?? Date.now)(),
    status: 'pending' as const,
  };

  // A new skill whose name is taken by now is offered as an update of that skill
  if (existing) {
    const scope = existing.source as SkillProposalScope;
    const file = join(existing.path, 'SKILL.md');
    let current: string;
    try {
      current = readProjectText(file);
    } catch (error) {
      return { reason: `'${name}' could not be read (${clipError(error)})` };
    }
    let draft: string;
    try {
      draft = composeUpdatedDraft(current, description || undefined, body);
    } catch (error) {
      return { reason: `the current '${name}' could not be read as a skill (${clipError(error)})` };
    }
    if (draft.trim() === current.trim()) return { reason: `the update to '${name}' changes nothing` };
    const problem = draftProblem(draft, name);
    if (problem) return { reason: `the draft was dropped: ${problem}` };
    return {
      card: {
        ...base,
        kind: 'update',
        description: draftDescription(draft),
        draft,
        saveTo: [scope],
        target: { path: file, scope, sha256: sha256(current) },
      },
    };
  }

  if (!description.trim()) return { reason: 'the proposal had no description' };
  const draft = composeNewDraft(name, description, body);
  const problem = draftProblem(draft, name, { minSteps: 3 });
  if (problem) return { reason: `the draft was dropped: ${problem}` };
  const saveTo: SkillProposalScope[] = input.folder ? ['project', 'global'] : ['global'];
  return { card: { ...base, kind: 'new', description: draftDescription(draft), draft, saveTo } };
}

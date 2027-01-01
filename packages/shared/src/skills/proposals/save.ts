import { existsSync, mkdirSync, writeFileSync } from '../../utils/guarded-fs.ts';
import { dirname, join } from 'path';
import type { SkillProposalCard } from '@nexgile/core/types';
import { currentSkillsPolicy } from '../policy-state.ts';
import { skillLocationDir } from '../settings-data.ts';
import { invalidateSkillsCache, loadAllSkills } from '../storage.ts';
import { draftProblem, sha256 } from './draft.ts';
import type { SkillProposalReview, SkillProposalScope } from './types.ts';
import { mustNotLeadOut, readProjectText } from '../../agent/core/project-files.ts';

/**
 * Save on a skill suggestion (SKL-08, after the Coding Agent's save.ts): the draft written
 * to the folder the person chose, with the checks Settings → Skills' Create makes (the
 * skills policy among them), then checked to load. Nothing is overwritten that the person
 * did not review: an update is refused once its skill has changed since it was suggested,
 * a new skill once a skill of that name exists there. Throws with a translation key's last
 * part (`settings.skills.proposal.errors.<code>`), and `detail` on the error where it helps.
 */

export class SkillProposalSaveError extends Error {
  constructor(readonly code: 'scopeNotOffered' | 'draftProblem' | 'changedSince' | 'alreadyExists' | 'policy' | 'noFolder' | 'didNotLoad', readonly detail?: string) {
    super(code);
    this.name = 'SkillProposalSaveError';
  }
}

export interface SaveSkillProposalInput {
  card: SkillProposalCard;
  scope: SkillProposalScope;
  workspaceRoot: string;
}

/** Writes the draft; returns the SKILL.md written. */
export function saveSkillProposal({ card, scope, workspaceRoot }: SaveSkillProposalInput): string {
  if (!card.saveTo.includes(scope)) throw new SkillProposalSaveError('scopeNotOffered');
  // The draft is checked again: the card could have come from an older session file
  const problem = draftProblem(card.draft, card.name, card.kind === 'new' ? { minSteps: 3 } : {});
  if (problem) throw new SkillProposalSaveError('draftProblem', problem);
  const policy = currentSkillsPolicy();
  if (policy.failedClosed || !policy.installAllowed || policy.isForbidden(card.name)) throw new SkillProposalSaveError('policy');
  if (scope === 'project' && !policy.allowProjectSkills) throw new SkillProposalSaveError('policy');

  let file: string;
  if (card.kind === 'update') {
    const target = card.target;
    if (!target || target.scope !== scope) throw new SkillProposalSaveError('scopeNotOffered');
    let current: string;
    try {
      current = readProjectText(target.path);
    } catch {
      throw new SkillProposalSaveError('changedSince');
    }
    if (sha256(current) !== target.sha256) throw new SkillProposalSaveError('changedSince');
    file = target.path;
    mustNotLeadOut(file);
    writeFileSync(file, card.draft, 'utf-8');
  } else {
    const dir = skillLocationDir(scope, workspaceRoot, card.folder);
    if (!dir) throw new SkillProposalSaveError('noFolder');
    const folder = join(dir, card.name);
    file = join(folder, 'SKILL.md');
    if (existsSync(file)) throw new SkillProposalSaveError('alreadyExists', file);
    mkdirSync(folder, { recursive: true });
    writeFileSync(file, card.draft, { encoding: 'utf-8', flag: 'wx' });
  }
  invalidateSkillsCache();

  // It loads: the skills list shows it from where it was written
  const listed = loadAllSkills(workspaceRoot, scope === 'project' ? card.folder : undefined)
    .find(skill => skill.slug === card.name && join(skill.path, 'SKILL.md') === file);
  if (!listed) throw new SkillProposalSaveError('didNotLoad', dirname(file));
  return file;
}

/** What Review shows: the draft, and for an update the skill's file as it is now. */
export function reviewSkillProposal(card: SkillProposalCard): SkillProposalReview {
  if (card.kind !== 'update' || !card.target) return { draft: card.draft };
  try {
    return { draft: card.draft, current: readProjectText(card.target.path), path: card.target.path };
  } catch {
    return { draft: card.draft, path: card.target.path };
  }
}

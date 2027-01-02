/**
 * A session's mode as prompt text, with what this app adds to the mode's instructions
 * (MSH-02): the project's specs folder for the modes that write specs (Spec mode shares
 * the Spec agent's storage, Specs panel and approval gates; Bug Fix and Quick Spec use
 * the agents' own instructions), and the plan file for Plan.
 *
 * Node only (it resolves the project's specs folder).
 */

import { getProjectSpecsDir, resolveNexgileProjectRoot } from '../nexgile-project/paths.ts';
import { getBrowserSettings, isBrowserToolAvailable } from '../config/storage/browser-settings.ts';
import { getBugfixAgentPrompt, getQuickSpecAgentPrompt } from '@nexgile/spec-model/spec-agent-prompt';
import { ours } from '../message-rules/own-texts.ts';
import { COORDINATOR_MODE_SLUG, DATA_MODE_SLUG, DEFAULT_MODES, getAllModes, isPlanningModeSlug, modesWith, resolveSessionMode } from './builtin.ts';
import { loadGlobalModeInstructions, loadSessionModes } from './custom-modes-store.ts';
import { readModeRules } from './mode-sources.ts';
import { resolveConfigDir } from '../config/paths.ts';
import { isFolderTrusted } from '../config/trusted-folders.ts';
import { isOwnContainer } from '../sandbox/settings.ts';
import { areDatabasesOffered, isCompanyMapOffered } from '../databases/offered.ts';
import { getModePromptSection, getModeSwitchNotice, getModesListSection, getThreadModesSection, type ModePromptExtras } from './prompt.ts';
import { isToolOfferedInMode } from './tool-groups.ts';
import { resolvePromptPlaceholders } from './prompt-placeholders.ts';
import { browserCheckFor, getBrowserCheckSection } from './prompts/browser-check.ts';
import { ENVIRONMENT_SETUP_SECTION, WORKSPACE_SETUP_SECTION } from './prompts/coordinator-prompt.ts';
import { DATA_MAP_NOTE } from './prompts/data-prompt.ts';
import { modeHasGroup, type ModeConfig } from './types.ts';
import { getPreloadedSkillsSection, type PreloadedSkill } from './delegated-agent.ts';
import { loadAllSkills } from '../skills/storage.ts';
import { skillOverrideResolver } from '../skills/override-store.ts';
import { isSkillAvailableInMode } from '../skills/mode-availability.ts';
import { designSystemFor, getDesignSystemSection } from '../design-system/prompt';

export interface ModePromptContext {
  /** Workspace folder */
  workspaceRootPath?: string;
  /** Session working directory, when there is one */
  workingDirectory?: string;
  /**
   * What the "Check UI changes in the browser" section depends on (BRW-15). Missing: no section
   * (callers outside a session).
   */
  browser?: SessionBrowserContext;
  /**
   * The session is a sub-task (it has a parent): its mode's `skills:` are loaded into the prompt
   * as PRELOADED SKILLS (Coding Agent G6). The person's own chat never gets them.
   */
  subtask?: boolean;
}

/** The session's browser, as the mode's browser check sees it. */
export interface SessionBrowserContext {
  /** Settings > Browser > Check UI changes in the browser. */
  checkUiChanges: boolean;
  /** The session is offered browser_tool. */
  browserAvailable: boolean;
  /** The session's model sees images. */
  seesImages: boolean;
}

/** The browser context of a session with this agent profile and model, from the current settings. */
export function currentSessionBrowserContext(agentProfile: string | undefined, seesImages: boolean): SessionBrowserContext {
  return {
    checkUiChanges: getBrowserSettings().checkUiChanges,
    browserAvailable: isBrowserToolAvailable(agentProfile),
    seesImages,
  };
}

function specsDirFor(ctx: ModePromptContext): string | undefined {
  if (ctx.workspaceRootPath) {
    return getProjectSpecsDir(resolveNexgileProjectRoot({ workspaceRootPath: ctx.workspaceRootPath, workingDirectory: ctx.workingDirectory }));
  }
  return ctx.workingDirectory ? getProjectSpecsDir(ctx.workingDirectory) : undefined;
}

/** Where Spec mode's specs live in this app, and how its checkpoints meet the spec's page. */
export function specModeAppNote(specsDir: string): string {
  const dir = specsDir.replace(/[\\/]+$/, '');
  return `In this app: the specs folder is ${dir}/<name>/ (the project's .nexgile/specs, listed in the Specs panel); write the documents there with your file tools. When your first message starts a new spec, the app creates its folder with starter documents and tells you its name: fill those in. Each spec_checkpoint the user approves also approves that document on the spec's page; the user can approve it there too (Approve). A write to the next document is refused until the current one is approved: when a write is refused, call spec_checkpoint for the current document.`;
}

/** Where Plan mode writes its plan (this app's Plan File reminder). */
export const PLAN_MODE_APP_NOTE =
  'Plan File: write the plan as a Markdown file in the plansFolderPath named in <session_state> (for example <plansFolderPath>/<short-name>.md), then call plan_exit with that path. plan_exit shows the plan and asks the user to implement it here (in Code mode), keep planning (their feedback and comments on the plan then come back to you), or start a new session from it; end your reply after calling it.';

/** The folder a session's `.nexgilemodes` is read from. */
export function modesProjectRoot(ctx: ModePromptContext): string | undefined {
  if (ctx.workspaceRootPath) return resolveNexgileProjectRoot({ workspaceRootPath: ctx.workspaceRootPath, workingDirectory: ctx.workingDirectory });
  return ctx.workingDirectory;
}

/** The custom modes and changed built-in modes a session sees (MSH-05); pass as `customModes`. */
export function loadSessionModesFor(ctx: ModePromptContext): ModeConfig[] {
  let projectRoot: string | undefined;
  try {
    projectRoot = modesProjectRoot(ctx);
  } catch {
    // an unreadable folder: global modes only
  }
  return loadSessionModes({ projectRoot });
}

/** A session's mode, with custom modes and changed built-in texts (MSH-05). */
export function resolveSessionModeIn(modeSlug: string | null | undefined, ctx: ModePromptContext): ModeConfig {
  return resolveSessionMode(modeSlug, loadSessionModesFor(ctx));
}

/**
 * The text of a mode's rules folders (MSH-06): `<config>/rules/` and the folder's `.nexgile/rules/`
 * for every mode, then `<config>/rules-<slug>/` and the folder's `.nexgile/rules-<slug>/`; the
 * folder's only once it is trusted ('' when there are none).
 */
export function modeRulesFor(mode: ModeConfig, ctx: ModePromptContext): string {
  let projectRoot: string | undefined;
  try {
    projectRoot = modesProjectRoot(ctx);
  } catch {
    // an unreadable folder: global rules only
  }
  let projectTrusted = false;
  try {
    projectTrusted = !!projectRoot && isFolderTrusted(projectRoot);
  } catch {
    // the trusted-folders list could not be read: the folder's rules wait
  }
  return readModeRules(mode.slug, { projectRoot, configDir: resolveConfigDir(), projectTrusted });
}

let areModesRemembered = false;
/** The built-in modes as we wrote them, for the rules for messages (CTL-13): a text that somebody changed, and a mode of their own, is not ours. */
function rememberBuiltInModes(): void {
  if (areModesRemembered) return;
  areModesRemembered = true;
  for (const mode of DEFAULT_MODES) ours(resolvePromptPlaceholders(`${getModePromptSection(mode)}${getModeSwitchNotice(mode)}`));
  ours(WORKSPACE_SETUP_SECTION);
  ours(getModesListSection(DEFAULT_MODES));
  ours(getThreadModesSection(DEFAULT_MODES));
  ours(getDesignSystemSection({ lookup: { problems: [] } }));
}

/** This app's additions to a mode's instructions. */
export function modePromptExtras(mode: ModeConfig, ctx: ModePromptContext): ModePromptExtras {
  const notes: string[] = [];
  if (isPlanningModeSlug(mode.slug)) notes.push(PLAN_MODE_APP_NOTE);
  if (mode.slug === 'spec' || mode.slug === 'bugfix' || mode.slug === 'quick-spec') {
    const specsDir = specsDirFor(ctx);
    if (specsDir) {
      if (mode.slug === 'spec') notes.push(specModeAppNote(specsDir));
      else if (mode.slug === 'bugfix') notes.push(getBugfixAgentPrompt({ specsDir }));
      else notes.push(getQuickSpecAgentPrompt({ specsDir }));
    }
  }
  if (ctx.browser) {
    const check = browserCheckFor({
      setting: ctx.browser.checkUiChanges,
      browserAvailable: ctx.browser.browserAvailable,
      mode: mode.slug,
      modeUsesBrowser: modeHasGroup(mode, 'mcp'),
      customMode: !!mode.source,
      seesImages: ctx.browser.seesImages,
    });
    if (check) notes.push(getBrowserCheckSection(check));
  }
  if (mode.slug === DATA_MODE_SLUG && isCompanyMapOffered()) notes.push(DATA_MAP_NOTE);
  for (const note of notes) ours(resolvePromptPlaceholders(note));
  const designSystem = designSystemNote(mode, ctx);
  if (designSystem) notes.push(designSystem);
  return { appNotes: notes, globalInstructions: loadGlobalModeInstructions(), modeRules: modeRulesFor(mode, ctx) };
}

/**
 * DESIGN SYSTEM (ART-32, #265; Coding Agent AR-10): the design system in force for the chat's
 * folder (a thread's worktree, a project's folder), for the built-in UI Designer. Looked up when the
 * prompt is built; nothing when the session has no folder or the lookup fails.
 */
function designSystemNote(mode: ModeConfig, ctx: ModePromptContext): string | undefined {
  if (!ctx.workingDirectory) return undefined;
  try {
    const settings = designSystemFor({
      mode: mode.slug,
      customModes: mode.source ? [{ slug: mode.slug }] : [],
      cwd: ctx.workingDirectory,
    });
    return settings ? getDesignSystemSection(settings) : undefined;
  } catch {
    return undefined;
  }
}

/** The system-prompt section of a session's mode. */
export function getSessionModePromptSection(modeSlug: string | null | undefined, ctx: ModePromptContext): string {
  rememberBuiltInModes();
  const customModes = loadSessionModesFor(ctx);
  const mode = resolveSessionMode(modeSlug, customModes);
  // The shipped files' paths in place of their placeholders, over the whole section (role,
  // instructions and rules), so none reaches the model verbatim (Coding Agent `resolvePromptPlaceholders`)
  const written = getModePromptSection(mode, modePromptExtras(mode, ctx));
  const section = mode.slug === COORDINATOR_MODE_SLUG && isOwnContainer() ? written.replace(ENVIRONMENT_SETUP_SECTION, () => WORKSPACE_SETUP_SECTION) : written;
  const preloaded = ctx.subtask ? getPreloadedSkillsSection(preloadedSkillsFor(mode, ctx)) : '';
  return resolvePromptPlaceholders(`${section}${modesListFor(mode, customModes)}${preloaded ? `\n${preloaded}\n` : ''}`);
}

/**
 * The skills a sub-task's mode names in `skills:`, whole (Coding Agent `preloadedSkillsFor`): by
 * slug or name among the skills the session can load, skipping one switched off in Settings →
 * Skills (said so) and one limited to other modes (said not installed, as the agent's lookup
 * finds none for the mode). Undefined for a mode without the key.
 */
export function preloadedSkillsFor(mode: ModeConfig, ctx: ModePromptContext): PreloadedSkill[] | undefined {
  const names = mode.skills;
  if (!names?.length) return undefined;
  let all: ReturnType<typeof loadAllSkills> = [];
  try {
    if (ctx.workspaceRootPath) all = loadAllSkills(ctx.workspaceRootPath, modesProjectRoot(ctx));
  } catch {
    // unreadable skills: every name is reported not installed
  }
  let stateOf: (slug: string) => string = () => 'on';
  try {
    stateOf = skillOverrideResolver(ctx.workspaceRootPath);
  } catch {
    // unreadable choices: every skill counts as on
  }
  const skills: PreloadedSkill[] = [];
  for (const name of new Set(names)) {
    const skill = all.find(candidate => candidate.slug === name) ?? all.find(candidate => candidate.metadata.name === name);
    if (!skill || !isSkillAvailableInMode(skill.metadata.modeSlugs, mode.slug)) {
      skills.push({ name });
      continue;
    }
    if (stateOf(skill.slug) === 'off') {
      skills.push({ name, switchedOff: true });
      continue;
    }
    skills.push({ name, ...(skill.metadata.description ? { description: skill.metadata.description } : {}), instructions: skill.content.trim() });
  }
  return skills;
}

/**
 * The list of modes the session's mode is told of (Coding Agent `system.ts`): THREAD MODES for a
 * project's coordinator (start_thread takes a mode), MODES for a mode that can switch or delegate,
 * nothing for one that can do neither (Explore).
 */
export function modesListFor(mode: ModeConfig, customModes: readonly ModeConfig[]): string {
  const all = modesWith(getAllModes(customModes), { databases: areDatabasesOffered() });
  if (mode.slug === COORDINATOR_MODE_SLUG) return `\n${getThreadModesSection(all)}\n`;
  const canSwitch = isToolOfferedInMode(mode, 'mcp__session__switch_mode');
  const canDelegate = isToolOfferedInMode(mode, 'mcp__session__new_task');
  return canSwitch || canDelegate ? `\n${getModesListSection(all)}\n` : '';
}

/** The one-time notice for the first message after a session's mode changed. */
export function getSessionModeSwitchNotice(modeSlug: string | null | undefined, ctx: ModePromptContext): string {
  rememberBuiltInModes();
  const mode = resolveSessionModeIn(modeSlug, ctx);
  return resolvePromptPlaceholders(getModeSwitchNotice(mode, modePromptExtras(mode, ctx)));
}

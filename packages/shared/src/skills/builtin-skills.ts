/**
 * The skills Nexgile ships (SKL-06, the Coding Agent's SK-23): `packages/agent-resources/resources/skills/<name>/SKILL.md`,
 * which the build copies into the app (`getBundledAssetsDir('skills')`).
 *
 * They load as skills of their own source, `builtin`: below every other skill of the same name
 * (the person's own, the workspace's, the folder's, an organisation's), read only, and each
 * language skill gated by `paths`, so it costs nothing in a folder that has none of its files.
 * Settings → Skills lists them under "Included with Nexgile", with Replaced when another skill
 * of the name is used instead.
 */

import { existsSync, statSync } from '../utils/guarded-fs.ts';
import { isCodeGraphOffered } from '../code-graph/index.ts';
import { COWORK_SPECS_SERVER } from '../specs/cowork-specs.ts';
import { getBundledAssetsDir } from '../utils/paths.ts';

/** The folder's name in the app's resources. */
export const BUILTIN_SKILLS_FOLDER = 'skills';

let dirOverride: string | null | undefined;

/** For tests: where the built-in skills are (`null`: none). `undefined` restores the default. */
export function setBuiltinSkillsDirForTests(dir: string | null | undefined): void {
  dirOverride = dir;
}

/** The built-in skills' folder, or undefined when no copy can be found. */
export function builtinSkillsDir(): string | undefined {
  if (dirOverride !== undefined) return dirOverride ?? undefined;
  const fromEnv = process.env.NEXGILE_BUILTIN_SKILLS_DIR;
  const candidate = fromEnv || getBundledAssetsDir(BUILTIN_SKILLS_FOLDER);
  try {
    return candidate && existsSync(candidate) && statSync(candidate).isDirectory() ? candidate : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Built-in skills that are about one tool, by name, with that tool. Without the tool the
 * skill is never offered: every step of `code-graph` names `nxgraph_explore`, and every step of
 * `nexgile-work-item` (a copy of the one that each organisation's Skills Library starts with, written by
 * `packages/spec-model/scripts/work-item-skill.ts`) goes through the `nexgile-specs` MCP server. `incident-investigation` ends
 * with `report_incident`, which only a thread has that looks into an alarm (AUT-6). `find-slow-places` and `find-missing-tests`
 * prove a repair with `measure`, which only a thread has that repairs what a search found (SCN-5).
 */
export const BUILTIN_SKILL_NEEDS_TOOL: Readonly<Record<string, string>> = {
  'code-graph': 'nxgraph_explore',
  'nexgile-work-item': COWORK_SPECS_SERVER,
  'incident-investigation': 'report_incident',
  'find-slow-places': 'measure',
  'find-missing-tests': 'measure',
};

/** Tools that only some threads have, once there is such a thread here. */
const ofThreads = new Set<string>();
const offer = (tool: string, offered: boolean): boolean => {
  const isNew = ofThreads.has(tool) !== offered;
  if (offered) ofThreads.add(tool);
  else ofThreads.delete(tool);
  return isNew;
};
/** From now on a thread looks into alarms here. Answers whether that is new: then the caller calls `invalidateSkillsCache()`. */
export const offerIncidentSkill = (offered = true): boolean => offer('report_incident', offered);
/** From now on a thread proves its repair with numbers here. The answer is the same. */
export const offerMeasuringSkills = (offered = true): boolean => offer('measure', offered);

let specsOffered: (() => boolean) | null = null;

/**
 * Whether chats here can have the Specs of Nexgile (CWK-1): a cloud workspace's runner connects them by itself, and on a
 * computer somebody signed in. Null: never. Call `invalidateSkillsCache()` after a change.
 */
export function setSpecsOffered(offered: (() => boolean) | null): void {
  specsOffered = offered;
}

/** Whether chats have a tool `BUILTIN_SKILL_NEEDS_TOOL` names. */
const isToolOffered = (tool: string): boolean =>
  (tool === 'nxgraph_explore' && isCodeGraphOffered()) || ofThreads.has(tool) || (tool === COWORK_SPECS_SERVER && specsOffered?.() === true);

/** Whether a built-in skill can be used here: its tool, if it needs one, is offered. */
export function isBuiltinSkillUsable(name: string, toolOffered: (tool: string) => boolean = isToolOffered): boolean {
  const tool = Object.prototype.hasOwnProperty.call(BUILTIN_SKILL_NEEDS_TOOL, name) ? BUILTIN_SKILL_NEEDS_TOOL[name] : undefined;
  return tool === undefined || toolOffered(tool);
}

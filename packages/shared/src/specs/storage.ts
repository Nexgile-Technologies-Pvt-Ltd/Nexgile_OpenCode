/**
 * Spec storage: list, load, create and delete specs in a project's
 * `.nexgile/specs/` folder. See ./types.ts for the folder layout.
 */

import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from '../utils/guarded-fs.ts';
import { join, resolve, sep } from 'path';
import { getProjectSpecsDir } from '../nexgile-project/paths.ts';
import {
  SPEC_DOC_FILE_NAMES,
  SPEC_DOC_KINDS_BY_TYPE,
  type CreateSpecOptions,
  type SpecDetail,
  type SpecDocInfo,
  type SpecDocKind,
  type SpecSummary,
  type SpecTaskProgress,
  type SpecType,
} from '@nexgile/spec-model/types';
import { buildStarterDocument } from '@nexgile/spec-model/starter-documents';
import { writtenLanguage } from '@nexgile/spec-model/ears-languages';
import { nextFreeSpecName, slugifySpecName } from '@nexgile/spec-model/spec-names';
import { approvePhase, createWorkflowState, defaultFlowForType, flowPhases, reopenPhase, type SpecWorkflowState } from '@nexgile/spec-model/flows';
import { readWorkflowState, writeWorkflowState } from './workflow-store.ts';
import { parsePropertiesDoc, PROPERTIES_FILE_NAME } from './property-tests.ts';
import { parseTasksMd, tasksProgress } from '@nexgile/spec-model/tasks-md';
import { readProjectText } from '../agent/core/project-files.ts';

// SPC-01: the spec name rules live in spec-model, so platform-api names specs as this module does.
export { slugifySpecName };

/**
 * Whether `name` can name a spec folder: one path segment, not hidden. Specs
 * created by hand may use other characters than createSpec's slugs.
 */
export function isValidSpecName(name: string): boolean {
  return !!name
    && name.length <= 255
    && !name.startsWith('.')
    && !/[/\\\0]/.test(name)
    && name.trim() === name;
}

/** `<projectRoot>/.nexgile/specs/<name>`. Throws for a name that is not one folder. */
export function getSpecDir(projectRoot: string, name: string): string {
  if (!isValidSpecName(name)) throw new Error(`Invalid spec name: ${name}`);
  const specsDir = resolve(getProjectSpecsDir(projectRoot));
  const dir = resolve(specsDir, name);
  if (!dir.startsWith(specsDir + sep)) throw new Error(`Invalid spec name: ${name}`);
  return dir;
}

/**
 * Done / total of the tasks that run (required leaves), as the Tasks tab and "Run all Tasks"
 * count them (`tasksProgress`). Counting every checkbox, parents included, showed "Tasks 0/10"
 * over a plan of "7 tasks to do".
 */
function countTaskProgress(markdown: string): SpecTaskProgress {
  const { done, total } = tasksProgress(parseTasksMd(markdown));
  return { done, total };
}

/**
 * First paragraph after the first heading (skipping placeholders in angle brackets, and LNG-3's front matter with the
 * document's language).
 */
function extractDescription(markdown: string): string | undefined {
  const paragraph: string[] = [];
  for (const raw of markdown.split(/\r?\n/).slice(writtenLanguage(markdown)?.endLine ?? 0)) {
    const line = raw.trim();
    if (line.startsWith('#') || line.startsWith('<!--')) {
      if (paragraph.length > 0) break;
      continue;
    }
    if (!line) {
      if (paragraph.length > 0) break;
      continue;
    }
    paragraph.push(line);
  }
  const written = paragraph.join(' ').trim();
  if (!written || /^<.*>$/.test(written)) return undefined;
  // shown as plain text (the list, the head of the page): without the marks of code, bold and links
  const text = written.replace(/(?<!`)`+([^`]+)`+/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\[([^[\]]+)\]\((?:(?!\]\()[^)])*\)/g, '$1');
  return text.length > 200 ? `${text.slice(0, 197).replace(/[\ud800-\udbff]$/, '')}…` : text;
}

function mtimeOf(path: string): number | undefined {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return undefined;
  }
}

function readText(path: string): string | undefined {
  try {
    return readProjectText(path);
  } catch {
    return undefined;
  }
}

/** A spec is a bugfix spec when it has bugfix.md (and no requirements.md). */
function detectSpecType(dir: string): SpecType {
  const hasBugfix = existsSync(join(dir, SPEC_DOC_FILE_NAMES.bugfix));
  const hasRequirements = existsSync(join(dir, SPEC_DOC_FILE_NAMES.requirements));
  return hasBugfix && !hasRequirements ? 'bugfix' : 'feature';
}

/** The spec's documents in workflow order: Design-First shows design.md first (E5-2). */
function docKindsOf(type: SpecType, workflow: SpecSummary['workflow']): readonly SpecDocKind[] {
  if (workflow && workflow.flow !== 'quick') {
    const phases = flowPhases(workflow.flow);
    const kinds = SPEC_DOC_KINDS_BY_TYPE[type];
    if (phases.length === kinds.length && phases.every(p => kinds.includes(p))) return phases;
  }
  return SPEC_DOC_KINDS_BY_TYPE[type];
}

function buildSummary(dir: string, name: string, contents?: Partial<Record<SpecDocKind, string>>): SpecSummary {
  const type = detectSpecType(dir);
  const workflow = readWorkflowState(dir) ?? undefined;
  const docs: SpecDocInfo[] = docKindsOf(type, workflow).map(kind => {
    const path = join(dir, SPEC_DOC_FILE_NAMES[kind]);
    const updatedAt = mtimeOf(path);
    return { kind, fileName: SPEC_DOC_FILE_NAMES[kind], path, exists: updatedAt !== undefined, ...(updatedAt !== undefined ? { updatedAt } : {}) };
  });
  const updatedAt = Math.max(mtimeOf(dir) ?? 0, ...docs.map(d => d.updatedAt ?? 0));
  const tasksDoc = docs.find(d => d.kind === 'tasks');
  const tasks = contents?.tasks ?? (tasksDoc?.exists ? readText(tasksDoc.path) : undefined);
  const mainDoc = docs.find(d => d.kind === 'requirements' || d.kind === 'bugfix') ?? docs[0]!;
  const main = contents?.[mainDoc.kind] ?? (mainDoc.exists ? readText(mainDoc.path) : undefined);
  const description = main ? extractDescription(main) : undefined;
  return {
    name,
    type,
    path: dir,
    docs,
    updatedAt,
    taskProgress: tasks ? countTaskProgress(tasks) : { done: 0, total: 0 },
    ...(description ? { description } : {}),
    ...(workflow ? { workflow } : {}),
  };
}

/** All specs of a project, sorted by name. A project without `.nexgile/specs/` has none. */
export function listSpecs(projectRoot: string): SpecSummary[] {
  const specsDir = getProjectSpecsDir(projectRoot);
  let entries: import('fs').Dirent[];
  try {
    entries = readdirSync(specsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter(entry => entry.isDirectory() && isValidSpecName(entry.name))
    .map(entry => buildSummary(join(specsDir, entry.name), entry.name))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** One spec with the contents of its documents, or null when it does not exist. */
export function loadSpec(projectRoot: string, name: string): SpecDetail | null {
  if (!isValidSpecName(name)) return null;
  const dir = getSpecDir(projectRoot, name);
  try {
    if (!statSync(dir).isDirectory()) return null;
  } catch {
    return null;
  }
  const type = detectSpecType(dir);
  const contents: Partial<Record<SpecDocKind, string>> = {};
  for (const kind of SPEC_DOC_KINDS_BY_TYPE[type]) {
    const text = readText(join(dir, SPEC_DOC_FILE_NAMES[kind]));
    if (text !== undefined) contents[kind] = text;
  }
  const properties = readText(join(dir, PROPERTIES_FILE_NAME));
  return {
    ...buildSummary(dir, name, contents),
    contents,
    ...(properties !== undefined ? { propertyTests: parsePropertiesDoc(properties) } : {}),
  };
}

/** Whether a spec folder of this name exists. */
export function specExists(projectRoot: string, name: string): boolean {
  if (!isValidSpecName(name)) return false;
  return existsSync(getSpecDir(projectRoot, name));
}

/**
 * A free spec folder name for `base` (slugified): `base`, else `base-2`, `base-3`…
 * Falls back to `spec` when `base` has no usable characters.
 */
export function nextAvailableSpecName(projectRoot: string, base: string): string {
  return nextFreeSpecName(base, (candidate) => specExists(projectRoot, candidate));
}

/**
 * Create a spec folder with the starter documents for its type
 * (requirements.md or bugfix.md, design.md, tasks.md). The folder name is
 * slugified from `name`; a name whose letters are not Latin ("登录") gets the
 * first free `spec`, `spec-2`…, as the web app names it. Throws when the name
 * has no letter or digit or the spec exists.
 */
export function createSpec(projectRoot: string, name: string, type: SpecType, options: CreateSpecOptions = {}): SpecSummary {
  if (!/[\p{L}\p{N}]/u.test(name)) throw new Error('A spec needs a name with at least one letter or digit');
  const slug = slugifySpecName(name) || nextAvailableSpecName(projectRoot, name);
  const dir = getSpecDir(projectRoot, slug);
  if (existsSync(dir)) throw new Error(`A spec named "${slug}" already exists`);
  mkdirSync(dir, { recursive: true });
  const title = name.trim() || slug;
  const flow = type === 'bugfix' ? 'bugfix' : options.flow && options.flow !== 'bugfix' ? options.flow : defaultFlowForType(type);
  const workflow = createWorkflowState(flow, { designLevel: options.designLevel });
  for (const kind of SPEC_DOC_KINDS_BY_TYPE[type]) {
    writeFileSync(join(dir, SPEC_DOC_FILE_NAMES[kind]), buildStarterDocument(kind, title, options.description, type, workflow.designLevel), 'utf-8');
  }
  writeWorkflowState(dir, options.sessionId ? { ...workflow, sessionId: options.sessionId } : workflow);
  return buildSummary(dir, slug);
}

/** Delete a spec folder and its documents. Returns false when it did not exist. */
export function deleteSpec(projectRoot: string, name: string): boolean {
  if (!specExists(projectRoot, name)) return false;
  rmSync(getSpecDir(projectRoot, name), { recursive: true, force: true });
  return true;
}

// ---------------------------------------------------------------------------
// Workflow and approval gates (E5-2)
// ---------------------------------------------------------------------------

/** A spec's workflow; specs made before workflows get their type's default flow. */
export function getSpecWorkflow(projectRoot: string, name: string): SpecWorkflowState | null {
  const dir = getSpecDir(projectRoot, name);
  if (!existsSync(dir)) return null;
  return readWorkflowState(dir) ?? createWorkflowState(defaultFlowForType(detectSpecType(dir)));
}

function updateSpecWorkflow(projectRoot: string, name: string, change: (state: SpecWorkflowState) => SpecWorkflowState): SpecWorkflowState {
  const state = getSpecWorkflow(projectRoot, name);
  if (!state) throw new Error(`Spec not found: ${name}`);
  const next = change(state);
  writeWorkflowState(getSpecDir(projectRoot, name), next);
  return next;
}

/** Record the user's approval of the spec's current phase (throws SpecGateError for any other phase). */
export function approveSpecPhase(projectRoot: string, name: string, phase: SpecDocKind): SpecWorkflowState {
  return updateSpecWorkflow(projectRoot, name, state => approvePhase(state, phase));
}

/** Withdraw the approval of a phase and every later one, so it can be revised. */
export function reopenSpecPhase(projectRoot: string, name: string, phase: SpecDocKind): SpecWorkflowState {
  return updateSpecWorkflow(projectRoot, name, state => reopenPhase(state, phase));
}

/** Remember the chat session that writes the spec: approvals made on the spec page are sent to it. */
export function bindSpecSession(projectRoot: string, name: string, sessionId: string): SpecWorkflowState {
  return updateSpecWorkflow(projectRoot, name, state => (state.sessionId === sessionId ? state : { ...state, sessionId }));
}

/** The spec a chat session writes (the one whose workflow names the session), or null. */
export function findSpecForSession(projectRoot: string, sessionId: string): SpecSummary | null {
  return listSpecs(projectRoot).find(spec => spec.workflow?.sessionId === sessionId) ?? null;
}

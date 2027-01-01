/**
 * Persistence of a spec's workflow state (`<specDir>/workflow.json`) and the
 * approval-gate check on the agent's file writes (E5-2).
 *
 * `checkSpecWriteGate` runs in the shared PreToolUse pipeline (both agent
 * backends): a write to a spec document that a gate still holds back is
 * blocked with a reason telling the agent to stop and ask for approval.
 * Specs without a workflow.json (or Quick Specs) are never gated.
 */
import { existsSync } from '../utils/guarded-fs.ts';
import { isAbsolute, resolve } from 'path';
import { atomicWriteFileSync } from '../utils/files.ts';
import { canWritePhase, docKindForFile, gateBlockReason, parseWorkflowState, type SpecWorkflowState } from '@nexgile/spec-model/flows';
import { mustNotLeadOut, readProjectText } from '../agent/core/project-files.ts';

export const WORKFLOW_FILE = 'workflow.json';

export function workflowStatePath(specDir: string): string {
  return resolve(specDir, WORKFLOW_FILE);
}

export function readWorkflowState(specDir: string): SpecWorkflowState | null {
  const path = workflowStatePath(specDir);
  if (!existsSync(path)) return null;
  try {
    return parseWorkflowState(JSON.parse(readProjectText(path)));
  } catch {
    return null;
  }
}

export function writeWorkflowState(specDir: string, state: SpecWorkflowState): void {
  mustNotLeadOut(workflowStatePath(specDir));
  atomicWriteFileSync(workflowStatePath(specDir), `${JSON.stringify(state, null, 2)}\n`);
}

/** `<anything>/.nexgile/specs/<name>/<file>` → spec dir, name and file; null otherwise. */
export function locateSpecDocument(filePath: string): { specDir: string; specName: string; fileName: string } | null {
  const norm = filePath.replace(/\\/g, '/');
  const m = /^(.*\/\.nexgile\/specs\/([^/]+))\/([^/]+)$/.exec(norm);
  if (!m) return null;
  // Same length as the input (only separators changed): keep the platform's own form of the folder.
  return { specDir: filePath.slice(0, m[1]!.length), specName: m[2]!, fileName: m[3]! };
}

const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const PATH_KEYS = ['file_path', 'path', 'notebook_path', 'filePath'] as const;
// Shell writes into a spec document: `> f`, `>> f`, `tee [-a] f`, `cp|mv src f`, `sed -i … f`.
const BASH_WRITE_RE =
  /(?:>>?|\btee\s+(?:-a\s+)?|\b(?:cp|mv)\s+(?:-\S+\s+)*\S+\s+|\bsed\s+-i\S*\s+(?:'[^']*'|"[^"]*"|\S+)\s+)\s*["']?([^\s"'|;&]*\.nexgile[\\/]specs[\\/][^\\/\s"']+[\\/](?:requirements|bugfix|design|tasks)\.md)/gi;

export type SpecGateResult = { blocked: false } | { blocked: true; reason: string };

/**
 * Whether an agent tool call would write a spec document that its workflow
 * gate still holds back. `baseDir` resolves relative paths (the session's
 * working directory, else the workspace folder).
 */
export function checkSpecWriteGate(toolName: string, input: Record<string, unknown>, baseDir: string): SpecGateResult {
  const targets: string[] = [];
  if (WRITE_TOOLS.has(toolName)) {
    for (const key of PATH_KEYS) {
      const v = input[key];
      if (typeof v === 'string' && v) {
        targets.push(v);
        break;
      }
    }
  } else if (toolName === 'Bash' && typeof input.command === 'string' && input.command.includes('.nexgile')) {
    for (const m of input.command.matchAll(BASH_WRITE_RE)) targets.push(m[1]!);
  }
  for (const target of targets) {
    const abs = isAbsolute(target) ? target : resolve(baseDir, target.replace(/^~(?=[\\/])/, process.env.HOME ?? '~'));
    const loc = locateSpecDocument(abs);
    if (!loc) continue;
    const kind = docKindForFile(loc.fileName);
    if (!kind) continue;
    const state = readWorkflowState(loc.specDir);
    if (!state) continue;
    if (!canWritePhase(state, kind)) return { blocked: true, reason: gateBlockReason(loc.specName, state, kind) };
  }
  return { blocked: false };
}

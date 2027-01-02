/**
 * Shared PreToolUse utilities and centralized PreToolUse pipeline.
 *
 * Individual utility functions (path expansion, skill qualification, etc.)
 * are used by the centralized `runPreToolUseChecks()` pipeline, which both
 * agent backends (Claude and Pi) call with normalized input and then translate
 * the result to their SDK-specific format. Pi hosts non-Anthropic model
 * providers (OpenAI, GitHub Copilot, Bedrock, etc.) under a single backend,
 * so they inherit this pipeline transparently.
 *
 * Pipeline steps:
 * 1. Permission mode check: Block tools disallowed by current mode
 * 1b. Custom agent tools: Block tools outside the selected agent's tools or in its deny list
 * 2. Source blocking: Block tools from inactive MCP sources
 * 3. Prerequisite check: Block source tools until guide.md is read
 * 4. call_llm detection: Intercept mcp__session__call_llm
 * 5. Input transforms: Path expansion, agent ignore files, config validation, skill qualification,
 *    metadata stripping, rtk rewrite, terminal command timeout
 * 6. Ask-mode prompt decision: Determine if user approval is needed
 *
 * Permission rules (issue #13, `permission-rules.ts`) cut across these: a deny rule
 * blocks before step 1, an allow rule can let a connector tool through Explore's
 * step 1, and ask/allow rules decide before step 6 (after the always-ask class).
 */

import { TOOL_SCRIPT_SERVER } from '../tool-script/names.ts';
import { existsSync, readFileSync } from '../../utils/guarded-fs.ts';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { expandPath } from '../../utils/paths.ts';
import { withPlainPaths } from '../../utils/file-place.ts';
import { filesHandedOver, foldersHandedOver, placesOf } from './handed-over.ts';
import { DEFAULT_CONFIG_DIR_NAME, resolveConfigDir } from '../../config/paths.ts';
import {
  detectConfigFileType,
  detectAppConfigFileType,
  validateConfigFileContent,
  formatValidationResult,
  type ConfigFileDetection,
} from '../../config/validators.ts';
import {
  CLI_DOMAIN_POLICIES,
  NEXGILE_AGENTS_CLI_BASH_GUARD_SCOPE_ENTRIES,
  NEXGILE_AGENTS_CLI_WORKSPACE_SCOPE_ENTRIES,
  type CliDomainNamespace,
} from '../../config/cli-domains.ts';
import { FEATURE_FLAGS } from '../../feature-flags.ts';
import { AGENTS_PLUGIN_NAME } from '../../skills/types.ts';
import { globalSkillsDirs, projectSkillsDirs, withModeSkillsDirs } from '../../skills/storage.ts';
import {
  shouldAllowToolInMode,
  isReadOnlyBashCommandWithConfig,
  getPermissionModeDiagnostics,
  PERMISSION_MODE_CONFIG,
  matchesAllowedWritePath,
  type PermissionMode,
} from '../mode-manager.ts';
import { apiCallOf, apiSourceOf } from '../../sources/api-call.ts';
import { evaluateApiEndpointPolicy, evaluateMcpToolPolicy } from '../source-policy.ts';
import { permissionsConfigCache, type PermissionsContext } from '../permissions-config.ts';
import { commandShellOf } from '../command-shell.ts';
import { asksNobody, readCommandsOf } from '../session-limits.ts';
import type { PrerequisiteCheckResult } from './prerequisite-manager.ts';
import type { SeenSettings } from './seen-settings.ts';
import { getBashRememberKey, getFileWriteRememberKey, getNetworkCommandDomains, type PermissionRemember } from './permission-remember.ts';
import { rewriteBashWithRtk } from './rtk-rewrite.ts';
import { withHookEnv } from '../../hooks/env-file.ts';
import { withoutVariables } from '../extra-env.ts';
import { alwaysAskBlockReason, alwaysAskPromptDescription, getAlwaysAskMatch, type AlwaysAskKind } from './always-ask.ts';
import {
  evaluatePermissionRules,
  permissionRuleAskBlockReason,
  permissionRuleBlockReason,
  permissionRulePromptDescription,
  ruleNamesPaths,
  suggestAllowRule,
  type PermissionRuleDecision,
} from './permission-rules.ts';
import { collectShellCommands, commandBaseName } from './shell-commands.ts';
import type { PermissionRule } from '../mode-types.ts';
import { applyCommandTimeout, type CommandTimeoutContext } from './command-timeout.ts';
import { wrapCommandForBashHost, type TerminalProfile } from '../../terminal/profiles.ts';
import { charsetBlockReason } from './charset-guard.ts';
import { checkToolAgainstAgentIgnore } from './ignore-guard.ts';
import { shellPathArguments } from './shell-path-arguments.ts';
import { readScopeRefusal } from './read-scope.ts';
import { helperToolRefusal } from './helper-tools.ts';
import { isComputerUseToolName, isPhoneToolName } from '../../computer-use/types.ts';
import { isDevServerToolName } from '../../dev-servers/types.ts';
import { devServerStartCommand } from '../../dev-servers/tool.ts';
import { isFolderTrusted, mayFolderBeTrusted } from '../../config/trusted-folders.ts';
import { readBrowserProjectFile } from '../../config/browser-project-approval.ts';
import {
  folderScopeBlockReason,
  folderScopePromptDescription,
  folderScopeRememberKey,
  getFolderScopeViolation,
} from './folder-scope.ts';
import { gitProgramOfCommand } from './git-programs.ts';
import { checkSpecWriteGate } from '../../specs/workflow-store.ts';
import { evaluateAgentToolPolicy, getSessionAgentToolPolicy } from '../../custom-agents/tool-policy.ts';
import { evaluateSessionModeToolUse, getSessionMode } from '../../modes/policy.ts';
import { browserAskPrompt, browserCommandRefusal } from '../../modes/browser-modes.ts';
import { browserCommandNames, normalizeBrowserCommand } from '../browser-tool-runtime.ts';
import { computerApprovalPrompt, computerCommand, isDecidedForComputer } from './computer-approval.ts';
import { delegationApprovalPrompt, delegationToolKind } from './delegation-approval.ts';
import { getDelegationAutoApprovals } from '../../config/storage/preferences.ts';
import { isManualPermissionMode } from '../mode-types.ts';
import { isArbitraryExecutionShellRule } from '../auto-mode/index.ts';
import type { GuardedModeRisk } from './guarded-mode.ts';
import { isPathInside, normalizeFolderPath } from '../../config/trusted-folders.ts';
import { shellWordToPath } from './folder-scope.ts';
import { threadMergeRefusal, threadToolMergeRefusal } from './thread-merge.ts';
import { getSessionAsHelper, getSessionReadScope, getSessionScopedToolCallbacks, getThreadApprovals, getThreadFolderAccess, getThreadMergeGrant, isDelegatedTurnCapReached, isThreadSession, sessionTriesOut } from '../session-scoped-tool-callback-registry.ts';
import { TURN_CAP_TOOL_REFUSAL } from '../../modes/delegated-agent.ts';
import { threadApprovalRules, threadBackgroundRefusal } from './thread-approval-rules.ts';
import { threadOwnCleanup } from './thread-own-cleanup.ts';
import { installFolders } from '../../sandbox/tool-folders.ts';
import { isOwnContainer } from '../../sandbox/settings.ts';
import { threadFolderRefusal } from '../../threads/folders.ts';
import { mcpServerNamesOf } from '../../sources/server-names.ts';
import { resolveNexgileProjectRoot } from '../../nexgile-project/paths.ts';
import { getSessionPath } from '../../sessions/storage.ts';
import { skillSwitchKey } from '../../projects/tools.ts';
import { CLOUD_PATH_REFUSAL, cloudFileToolRefusal, commandsTempRefusal } from './cloud-path-guard.ts';
import { engineFolderRefusal } from './engine-folder-guard.ts';
import { asEditOfFile, isSaveInEditor } from '../editor/index.ts';
import { agentScriptCommand, agentScriptsRunApart, isTransformDataToolName } from '../../sandbox/script-launch.ts';
import { appRecordsRefusal, ownerSettingsRefusal } from './owner-settings-guard.ts';
import { sharedChatRefusal } from './shared-chat-guard.ts';
import { personToolRefusal, rightsOfNow, type PersonCall } from './person-rights.ts';
import { parseMcpPromptCommand } from '../../slash-commands/mcp-prompts.ts';
import { approvalByRules, approvalWords, refusedByRules, type RuledCall } from './rule-checks.ts';

// ============================================================
// TYPES
// ============================================================

export interface PreToolUseContext {
  /** Current working directory or workspace root */
  workspaceRootPath: string;
  /** Workspace ID for skill qualification */
  workspaceId: string;
  /** Debug callback */
  onDebug?: (message: string) => void;
}

export interface PathExpansionResult {
  /** Whether any paths were modified */
  modified: boolean;
  /** The updated input (or original if not modified) */
  input: Record<string, unknown>;
}

export interface SkillQualificationResult {
  /** Whether the skill name was qualified */
  modified: boolean;
  /** The updated input */
  input: Record<string, unknown>;
}

export interface MetadataStrippingResult {
  /** Whether metadata was stripped */
  modified: boolean;
  /** The cleaned input */
  input: Record<string, unknown>;
}

export interface ConfigValidationResult {
  /** Whether validation passed */
  valid: boolean;
  /** Error message if validation failed */
  error?: string;
}

// ============================================================
// BUILT-IN TOOLS
// ============================================================

/** SDK built-in tools that should NOT have metadata stripped */
export const BUILT_IN_TOOLS = new Set([
  'Bash',
  'Read',
  'Write',
  'Edit',
  'Glob',
  'Grep',
  'WebFetch',
  'WebSearch',
  'Task',
  'TodoWrite',
  'MultiEdit',
  'NotebookEdit',
  'KillShell',
  'SubmitPlan',
  'Skill',
  'SlashCommand',
  'TaskStop',
]);

/** Tools that operate on file paths */
export const FILE_PATH_TOOLS = new Set([
  'Read',
  'Write',
  'Edit',
  'MultiEdit',
  'Glob',
  'Grep',
  'NotebookEdit',
]);

/** Tools that can write config files */
export const CONFIG_WRITE_TOOLS = new Set(['Write', 'Edit']);

/** File tools blocked for labels domain. */
export const LABELS_BLOCKED_FILE_TOOLS = new Set(['Read', 'Write', 'Edit']);


// ============================================================
// PATH EXPANSION
// ============================================================

/** The app's own docs as the prompts and the guides name them, also where the app keeps its state elsewhere (NEXGILE_CONFIG_DIR). */
const APP_DOCS = `~/${DEFAULT_CONFIG_DIR_NAME}/docs`;

function expandToolPath(path: string): string {
  if (path === APP_DOCS || path.startsWith(`${APP_DOCS}/`)) return join(resolveConfigDir(), 'docs', path.slice(APP_DOCS.length + 1));
  return expandPath(path);
}

/** Tools that only read a file. */
const FILE_READ_TOOLS = new Set(['Read', 'Glob', 'Grep']);

/**
 * One of the app's docs under a folder that the model made up: file tools take absolute paths, so a model writes
 * `~/.nexgile-opencode/docs/x.md` out itself and guesses the home folder (`/root/.nexgile-opencode/docs/x.md`) or the
 * place in the config folder (`/data/config/workspaces/cloud/.nexgile/docs/x.md`). Null when the path is something else
 * or is there.
 */
function guessedAppDoc(path: string): string | null {
  const slashes = path.replace(/\\/g, '/');
  const isInConfig = slashes.startsWith(`${resolveConfigDir().replace(/\\/g, '/')}/`);
  const marker = isInConfig ? '/docs' : APP_DOCS.slice(1);
  const at = slashes.lastIndexOf(marker);
  if (at < 0) return null;
  const rest = slashes.slice(at + marker.length);
  if ((rest !== '' && !rest.startsWith('/')) || rest.split('/').includes('..') || existsSync(path)) return null;
  const doc = join(resolveConfigDir(), 'docs', rest);
  return existsSync(doc) ? doc : null;
}

/**
 * Expand ~ paths in file tool inputs, and find the app's docs where a model guessed the home folder.
 *
 * Handles multiple path parameters:
 * - file_path: Used by Read, Write, Edit, MultiEdit
 * - notebook_path: Used by NotebookEdit
 * - path: Used by Glob, Grep
 *
 * @param toolName - The SDK tool name
 * @param input - The tool input object
 * @param onDebug - Optional debug callback
 * @returns PathExpansionResult with modified flag and updated input
 */
export function expandToolPaths(
  toolName: string,
  input: Record<string, unknown>,
  onDebug?: (message: string) => void
): PathExpansionResult {
  if (!FILE_PATH_TOOLS.has(toolName)) {
    return { modified: false, input };
  }

  let updatedInput: Record<string, unknown> | null = null;

  // Expand file_path if present and starts with ~
  if (typeof input.file_path === 'string' && input.file_path.startsWith('~')) {
    const expandedPath = expandToolPath(input.file_path);
    onDebug?.(`Expanding path: ${input.file_path} → ${expandedPath}`);
    updatedInput = { ...input, file_path: expandedPath };
  }

  // Expand notebook_path if present and starts with ~
  if (typeof input.notebook_path === 'string' && input.notebook_path.startsWith('~')) {
    const expandedPath = expandToolPath(input.notebook_path);
    onDebug?.(`Expanding notebook path: ${input.notebook_path} → ${expandedPath}`);
    updatedInput = { ...(updatedInput || input), notebook_path: expandedPath };
  }

  // Expand path if present and starts with ~ (for Glob, Grep)
  if (typeof input.path === 'string' && input.path.startsWith('~')) {
    const expandedPath = expandToolPath(input.path);
    onDebug?.(`Expanding search path: ${input.path} → ${expandedPath}`);
    updatedInput = { ...(updatedInput || input), path: expandedPath };
  }

  if (FILE_READ_TOOLS.has(toolName)) {
    for (const key of ['file_path', 'path']) {
      const value = (updatedInput || input)[key];
      const doc = typeof value === 'string' ? guessedAppDoc(value) : null;
      if (!doc) continue;
      onDebug?.(`The app's docs under a guessed home folder: ${String(value)} → ${doc}`);
      updatedInput = { ...(updatedInput || input), [key]: doc };
    }
  }

  return {
    modified: updatedInput !== null,
    input: updatedInput || input,
  };
}

// ============================================================
// SKILL QUALIFICATION
// ============================================================

/**
 * Ensure skill names are fully-qualified with the correct plugin prefix.
 *
 * The SDK resolves skills as `pluginName:skillSlug` where the plugin name is
 * read from `.claude-plugin/plugin.json` `name` field. Skills can live in 3 tiers:
 *   1. Workspace: {workspaceRoot}/skills/{slug}/ → plugin name from plugin.json
 *   2. Project:   {workingDir}/.nexgile/skills/{slug}/ or .agents/skills/{slug}/ → plugin name = ".agents"
 *   3. Global:    ~/.nexgile-opencode/skills/{slug}/ or ~/.agents/skills/{slug}/ → plugin name = ".agents"
 *
 * This function resolves the bare slug to the correct plugin prefix by checking
 * which directory actually contains the skill. It also handles re-qualifying
 * skills that were incorrectly qualified by the UI (which always uses the
 * workspace slug, even for global/project skills).
 *
 * @param input - The Skill tool input ({ skill: string, args?: string })
 * @param workspaceSlug - The workspace slug (from .claude-plugin/plugin.json name)
 * @param workspaceRootPath - Absolute path to the workspace root
 * @param workingDirectory - Absolute path to the current working directory (optional)
 * @param onDebug - Optional debug callback
 * @returns SkillQualificationResult with modified flag and updated input
 */
export function qualifySkillName(
  input: Record<string, unknown>,
  workspaceSlug: string,
  workspaceRootPath?: string,
  workingDirectory?: string,
  onDebug?: (message: string) => void
): SkillQualificationResult {
  const skill = input.skill as string | undefined;
  if (!skill) return { modified: false, input };

  // Extract the bare slug — strip any existing qualifier (e.g. "CraftAgentWS:commit" → "commit")
  const bareSlug = skill.includes(':') ? skill.split(':').pop()! : skill;
  if (!bareSlug) return { modified: false, input };

  // If we don't have the workspace root path, fall back to simple workspace-only qualification
  if (!workspaceRootPath) {
    if (skill.includes(':')) return { modified: false, input };
    const qualifiedSkill = `${workspaceSlug}:${skill}`;
    onDebug?.(`Skill tool: qualified "${skill}" → "${qualifiedSkill}" (legacy fallback)`);
    return { modified: true, input: { ...input, skill: qualifiedSkill } };
  }

  // Resolve which plugin tier contains this skill by checking SKILL.md existence
  const resolvedSkill = resolveSkillPlugin(bareSlug, workspaceSlug, workspaceRootPath, workingDirectory);

  if (resolvedSkill === skill) {
    // Already correctly qualified
    return { modified: false, input };
  }

  onDebug?.(`Skill tool: qualified "${skill}" → "${resolvedSkill}"`);
  return {
    modified: true,
    input: { ...input, skill: resolvedSkill },
  };
}

/**
 * Resolve a skill slug to its fully-qualified plugin:slug name by checking
 * which plugin directory actually contains the skill.
 */
function resolveSkillPlugin(
  bareSlug: string,
  workspaceSlug: string,
  workspaceRootPath: string,
  workingDirectory?: string,
): string {
  // Priority order matches loadAllSkills: project (highest) > workspace > global (lowest)

  // 1. Project: {workingDir}/.nexgile/skills/{slug}/SKILL.md or .agents/skills (NAM-06)
  // …and their `skills-<mode>` folders (SKL-09)
  if (workingDirectory && withModeSkillsDirs(projectSkillsDirs(workingDirectory)).some(({ dir }) => existsSync(join(dir, bareSlug, 'SKILL.md')))) {
    return `${AGENTS_PLUGIN_NAME}:${bareSlug}`;
  }

  // 2. Workspace: {workspaceRoot}/skills/{slug}/SKILL.md
  if (existsSync(join(workspaceRootPath, 'skills', bareSlug, 'SKILL.md'))) {
    return `${workspaceSlug}:${bareSlug}`;
  }

  // 3. Global: ~/.nexgile-opencode/skills/{slug}/SKILL.md or ~/.agents/skills (NAM-06)
  if (withModeSkillsDirs(globalSkillsDirs()).some(({ dir }) => existsSync(join(dir, bareSlug, 'SKILL.md')))) {
    return `${AGENTS_PLUGIN_NAME}:${bareSlug}`;
  }

  // Fallback: assume workspace plugin (original behavior)
  return `${workspaceSlug}:${bareSlug}`;
}

// ============================================================
// MCP METADATA STRIPPING
// ============================================================

/**
 * Strip _intent and _displayName metadata from tool inputs.
 *
 * These fields are injected into all tool schemas by the network interceptor
 * so Claude provides semantic intent for UI display. They must be stripped
 * before execution to avoid SDK validation errors and MCP server rejections.
 *
 * The extraction for UI happens in tool-matching.ts BEFORE this stripping.
 *
 * @param toolName - The tool name
 * @param input - The tool input object
 * @param onDebug - Optional debug callback
 * @returns MetadataStrippingResult with modified flag and cleaned input
 */
export function stripToolMetadata(
  toolName: string,
  input: Record<string, unknown>,
  onDebug?: (message: string) => void
): MetadataStrippingResult {
  const hasMetadata = '_intent' in input || '_displayName' in input;

  if (!hasMetadata) {
    return { modified: false, input };
  }

  // Strip the metadata fields
  const { _intent, _displayName, ...cleanInput } = input;
  onDebug?.(`Stripped tool metadata from ${toolName}: _intent=${!!_intent}, _displayName=${!!_displayName}`);

  return {
    modified: true,
    input: cleanInput,
  };
}

/**
 * @deprecated Use stripToolMetadata instead. This alias is kept for backwards compatibility.
 */
export const stripMcpMetadata = stripToolMetadata;

// ============================================================
// CONFIG FILE VALIDATION
// ============================================================

/**
 * Validate config file writes before they happen.
 *
 * For Write/Edit operations on workspace config files, validates the
 * resulting content before allowing the write to proceed. This prevents
 * invalid configs from ever reaching disk.
 *
 * Validates:
 * - sources/{slug}/config.json
 * - skills/{slug}/SKILL.md
 * - statuses/config.json
 * - permissions.json
 * - theme.json
 * - tool-icons/tool-icons.json
 *
 * @param toolName - 'Write' or 'Edit'
 * @param input - The tool input (with expanded paths)
 * @param workspaceRootPath - The workspace root path for detection
 * @param onDebug - Optional debug callback
 * @returns ConfigValidationResult with valid flag and optional error
 */
export function validateConfigWrite(
  toolName: string,
  input: Record<string, unknown>,
  workspaceRootPath: string,
  onDebug?: (message: string) => void
): ConfigValidationResult {
  if (!CONFIG_WRITE_TOOLS.has(toolName)) {
    return { valid: true };
  }

  const filePath = input.file_path as string | undefined;
  if (!filePath) {
    return { valid: true };
  }

  // Check workspace-scoped configs first, then app-level configs
  const detection: ConfigFileDetection | null =
    detectConfigFileType(filePath, workspaceRootPath) ?? detectAppConfigFileType(filePath);

  if (!detection) {
    // Not a config file - allow
    return { valid: true };
  }

  let contentToValidate: string | null = null;

  if (toolName === 'Write') {
    // For Write, the full file content is in input.content
    contentToValidate = input.content as string;
  } else if (toolName === 'Edit') {
    // For Edit, simulate the replacement on the current file content
    try {
      const currentContent = readFileSync(filePath, 'utf-8');
      const oldString = input.old_string as string;
      const newString = input.new_string as string;
      const replaceAll = input.replace_all as boolean | undefined;
      contentToValidate = replaceAll
        ? currentContent.replaceAll(oldString, newString)
        : currentContent.replace(oldString, newString);
    } catch {
      // File doesn't exist yet or can't be read — skip validation
      // (Write tool will create it; Edit will fail on its own)
      return { valid: true };
    }
  }

  if (!contentToValidate) {
    return { valid: true };
  }

  const validationResult = validateConfigFileContent(detection, contentToValidate);

  if (validationResult && !validationResult.valid) {
    onDebug?.(
      `Config validation blocked ${toolName} to ${detection.displayFile}: ${validationResult.errors.length} errors`
    );
    return {
      valid: false,
      error: `Cannot write invalid config to ${detection.displayFile}.\n\n${formatValidationResult(validationResult)}\n\nFix the errors above and try again.`,
    };
  }

  return { valid: true };
}

function buildCliDomainBlockMessage(namespace: CliDomainNamespace, context: string): string {
  const policy = CLI_DOMAIN_POLICIES[namespace]
  const noun = namespace === 'automation' ? 'automation' : namespace
  const quickExamplesHeading = namespace === 'label' ? 'Quick examples:' : 'Examples:'

  return [
    `${context}`,
    `Use \`craft-agent ${namespace} ...\` instead.`,
    `Run \`${policy.helpCommand}\` for the full ${noun} command reference.`,
    '',
    quickExamplesHeading,
    ...policy.quickExamples.map(example => `  ${example}`),
  ].join('\n')
}

function getWorkspaceRelativePath(
  filePath: string,
  workspaceRootPath: string,
  workingDirectory?: string,
): string | null {
  const normalizedWorkspaceRoot = resolve(workspaceRootPath).replace(/\\/g, '/').replace(/\/?$/, '/');
  const resolvedPath = filePath.startsWith('/')
    ? resolve(filePath)
    : resolve(workingDirectory ?? workspaceRootPath, filePath);
  const normalizedPath = resolvedPath.replace(/\\/g, '/');
  if (!normalizedPath.startsWith(normalizedWorkspaceRoot)) return null;

  return normalizedPath.slice(normalizedWorkspaceRoot.length);
}

function matchesPathScope(relativePath: string, scope: string): boolean {
  if (scope.endsWith('/**')) {
    const prefix = scope.slice(0, -3)
    return relativePath === prefix || relativePath.startsWith(`${prefix}/`)
  }

  if (scope.includes('*')) {
    const escaped = scope
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '[^/]+')
    return new RegExp(`^${escaped}$`).test(relativePath)
  }

  return relativePath === scope
}

function detectCliNamespaceFromConfigDetection(detection: ConfigFileDetection): CliDomainNamespace | null {
  if (detection.type === 'labels') return 'label'
  if (detection.type === 'automations') return 'automation'
  if (detection.type === 'source') return 'source'
  if (detection.type === 'skill') return 'skill'
  return null
}

/**
 * For selected config domains, enforce CLI usage instead of direct file operations.
 * - labels/**: strict block on Read/Write/Edit
 * - sources/{slug}/config.json: redirect on Write/Edit
 * - skills/{slug}/SKILL.md: redirect on Write/Edit
 * - automations.json: redirect on Write/Edit
 */
export function getConfigCliRedirect(
  toolName: string,
  input: Record<string, unknown>,
  workspaceRootPath: string,
  workingDirectory?: string,
): { message: string } | null {
  const filePath = input.file_path as string | undefined;

  if (filePath && LABELS_BLOCKED_FILE_TOOLS.has(toolName)) {
    const relativePath = getWorkspaceRelativePath(filePath, workspaceRootPath, workingDirectory)
    if (relativePath) {
      const labelsScopeMatch = NEXGILE_AGENTS_CLI_WORKSPACE_SCOPE_ENTRIES.find(
        entry => entry.namespace === 'label' && matchesPathScope(relativePath, entry.scope)
      )
      if (labelsScopeMatch) {
        return {
          message: buildCliDomainBlockMessage(
            'label',
            `Direct ${toolName} operations in labels/ are blocked.`
          ),
        }
      }
    }
  }

  if (!CONFIG_WRITE_TOOLS.has(toolName)) return null;
  if (!filePath) return null;

  const detection =
    detectConfigFileType(filePath, workspaceRootPath) ?? detectAppConfigFileType(filePath);
  if (!detection) return null;

  const namespace = detectCliNamespaceFromConfigDetection(detection)
  if (!namespace) return null

  return {
    message: buildCliDomainBlockMessage(
      namespace,
      `Direct ${toolName} operations in ${detection.displayFile} are blocked.`
    ),
  }
}

/**
 * Block bash commands that operate on guarded config paths unless they use craft-agent commands.
 * Current guarded domains in Bash are declared in shared CLI domain policy.
 */
export function getConfigDomainBashRedirect(
  input: Record<string, unknown>,
  workspaceRootPath: string,
  workingDirectory?: string,
): { message: string } | null {
  const command = typeof input.command === 'string' ? input.command.trim() : '';
  if (!command) return null;

  if (/^craft-agent\s+(label|automation|source|skill)\b/.test(command)) {
    return null;
  }

  const baseDir = resolve(workingDirectory ?? workspaceRootPath);
  const tokenRegex = /'([^']+)'|"([^"]+)"|([^\s'";|&()<>]+)/g;
  const candidates: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(command)) !== null) {
    const candidate = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (!candidate) continue;
    if (!candidate.includes('/') && !candidate.includes('\\') && !candidate.endsWith('.json') && !candidate.endsWith('.jsonl')) {
      continue;
    }
    candidates.push(candidate);
  }

  const bashGuardEntries: Array<{ namespace: CliDomainNamespace; scope: string }> = NEXGILE_AGENTS_CLI_BASH_GUARD_SCOPE_ENTRIES

  for (const candidate of candidates) {
    const relativePath = getWorkspaceRelativePath(candidate, workspaceRootPath, baseDir);
    if (!relativePath) continue;

    for (const entry of bashGuardEntries) {
      if (!matchesPathScope(relativePath, entry.scope)) continue

      const context = entry.namespace === 'label'
        ? 'Direct Bash operations targeting the workspace labels/ folder are blocked.'
        : `Direct Bash operations targeting \`${relativePath}\` are blocked.`

      return {
        message: buildCliDomainBlockMessage(entry.namespace, context),
      }
    }
  }

  return null;
}

// ============================================================
// CENTRALIZED PRETOOLUSE PIPELINE
// ============================================================

/**
 * Discriminated union result from `runPreToolUseChecks()`.
 * Each agent translates these into its SDK-specific format via a simple switch.
 */
export type PreToolUseCheckResult =
  | { type: 'allow'; byRule?: string }
  | { type: 'modify'; input: Record<string, unknown>; byRule?: string }
  | { type: 'block'; reason: string; source?: 'prerequisite' }
  | {
      type: 'prompt';
      promptType: 'bash' | 'file_write' | 'mcp_mutation' | 'api_mutation' | 'admin_approval';
      description: string;
      command?: string;
      modifiedInput?: Record<string, unknown>;
      appName?: string;
      reason?: string;
      impact?: string;
      requiresSystemPrompt?: boolean;
      rememberForMinutes?: number;
      commandHash?: string;
      approvalTtlSeconds?: number;
      /** What an "Always Allow" answer stores. Absent: the prompt cannot be remembered. */
      remember?: PermissionRemember;
      /** Set for the always-ask class (issue #12): asks in every mode, never remembered. */
      alwaysAsk?: AlwaysAskKind;
      /** The rule an "Always Deny" answer saves to the workspace permissions.json (issue #13). */
      denyRule?: PermissionRule;
      /** "Yes, and don't ask again for: …": the rule it saves (Claude Code's; `suggestAllowRule`). */
      allowRule?: PermissionRule;
      /** "Yes, allow all edits during this session": switches the chat to Edit automatically. */
      offerAcceptEdits?: boolean;
      /** "Yes, and switch to auto mode": a command prompt in Manual or Edit automatically. */
      offerAutoMode?: boolean;
      /** Auto mode left this call with the person, and why (a paused auto mode resumes when it is approved). */
      autoModeRisk?: GuardedModeRisk;
      /** A permission rule (a connector tool's "Always ask") asked for it: only "Allow once" or decline. */
      byAskRule?: boolean;
    }
  | { type: 'source_activation_needed'; sourceSlug: string; sourceExists: boolean }
  | { type: 'call_llm_intercept'; input: Record<string, unknown> }
  | { type: 'spawn_session_intercept'; input: Record<string, unknown> };

/**
 * Input for `runPreToolUseChecks()`. Each agent builds this from its SDK-specific
 * hook input. All fields needed for the pipeline are normalized here.
 */
export interface PreToolUseInput {
  /** SDK-normalized tool name (PascalCase for built-in, mcp__server__tool for MCP) */
  toolName: string;
  /** Tool input object */
  input: Record<string, unknown>;
  /** Current session ID */
  sessionId: string;
  /** Current permission mode */
  permissionMode: PermissionMode;
  /** Absolute path to workspace root */
  workspaceRootPath: string;
  /** Workspace ID or slug for skill qualification */
  workspaceId: string;
  /** Plans folder path for the session (writes allowed in explore mode) */
  plansFolderPath?: string;
  /** Data folder path (writes allowed in explore mode for transform_data output) */
  dataFolderPath?: string;
  /** Working directory override (for skill resolution) */
  workingDirectory?: string;
  /** Multi-root (E2-10): the session's extra folders. Connected like the working directory. */
  additionalDirectories?: string[];
  /** Currently active source slugs */
  activeSourceSlugs: string[];
  /** All available sources (for source-exists check) */
  allSourceSlugs: string[];
  /** Whether the agent supports source activation (has onSourceActivationRequest callback) */
  hasSourceActivation: boolean;
  /** Project tools (PRJ-08): false for a skill switched off for the session's project */
  isSkillAllowed?: (slug: string) => boolean;
  /** Why a skill is not available in the session's mode (SKL-09), else undefined */
  skillRefusal?: (slug: string) => string | undefined;
  /** PermissionManager for session-scoped whitelists */
  permissionManager: PermissionManagerLike;
  /** PrerequisiteManager for guide.md checking */
  prerequisiteManager?: PrerequisiteManagerLike;
  /** Backend metadata (e.g. Pi forwards intent / displayName via input.metadata) */
  backendMetadata?: { intent?: string; displayName?: string };
  /** Keep `_intent` on source tools: Claude's source proxies require it and take it out themselves */
  keepSourceToolIntent?: boolean;
  /** RTK Bash-rewrite context (undefined when toggle is off or rtk binary missing) */
  rtkContext?: import('./rtk-rewrite.ts').RtkContext;
  /** Terminal command timeout (Settings): caps Bash `timeout`. Undefined when the setting is off. */
  commandTimeout?: CommandTimeoutContext;
  /**
   * Default terminal profile (#32) the agent's commands run in. `wrapBash` (Claude): rewrite the
   * Bash command so the bash host starts the profile's shell; Pi runs its tool through the
   * profile itself and only passes the profile so rtk stays off for non-POSIX shells.
   */
  shellProfile?: { profile: TerminalProfile; wrapBash: boolean; platform?: NodeJS.Platform };
  /**
   * Claude: the folder of the variables hooks keep for the agent's commands (`CLAUDE_ENV_FILE`,
   * hooks/env-file.ts). Bash and Monitor commands run its files first, as in Claude Code.
   * Pi applies them in its shell tool instead and leaves this unset.
   */
  hookEnvDir?: string;
  /** Claude: secrets that a set of rules took away since its process started (CTL-6), and what the program sets for itself (MCH-11). Bash and Monitor commands begin without them; Pi leaves them out itself. */
  variablesTakenAway?: readonly string[];
  /** Claude: its file tools write every file as UTF-8, so they do not write one in another character set (charset-guard.ts) */
  fileToolsWriteUtf8?: boolean;
  /** Set by `checkDevServerCall`: this Bash call is the command a `dev_server` start runs */
  devServerStart?: boolean;
  /**
   * Whether anyone can answer a prompt in this session (the host's `GuardedModeCheck.isAttended`:
   * an automation, a task run or a hidden session cannot). Plan asks before a call it does not run
   * by itself only when someone can, and refuses it otherwise, as Claude Code's plan mode keeps its
   * blocks without an interactive terminal (`-p`, SDK runs). Unset: someone can.
   */
  canAsk?: () => boolean;
  /** Debug callback */
  onDebug?: (message: string) => void;
}

/**
 * Minimal interface for PermissionManager that runPreToolUseChecks() depends on.
 * This keeps the pipeline testable without importing the full PermissionManager.
 */
export interface PermissionManagerLike {
  isCommandWhitelisted(command: string): boolean;
  getBaseCommand(command: string): string;
  isDomainWhitelisted(domain: string): boolean;
}

/**
 * Minimal interface for PrerequisiteManager.
 */
export interface PrerequisiteManagerLike {
  checkPrerequisites(toolName: string): PrerequisiteCheckResult;
  /** Bash's check: files the command prints (cat, head, sed -n …) count as read. */
  checkBashPrerequisites(command: string): PrerequisiteCheckResult;
  /** Keeps a call from replacing a list of the app that somebody else changed since this session read it. */
  settings?: Pick<SeenSettings, 'refusal'>;
}

/** Built-in MCP servers that are always available (not user sources) */
// The app's own servers: the tool-script server (MCP-09) is not a source to activate
const BUILT_IN_MCP_SERVERS = new Set(['session', TOOL_SCRIPT_SERVER]);

/** File write tools that require permission in ask mode */
const FILE_WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

/**
 * Centralized PreToolUse pipeline.
 *
 * Synchronous except for the final result — all async work (source activation,
 * user prompting) is handled by the calling agent based on the result type.
 *
 * Pipeline:
 * 1. Permission mode check (shouldAllowToolInMode)
 * 2. Source blocking (inactive MCP sources)
 * 3. Prerequisite check (guide.md before source tools)
 * 4. call_llm interception
 * 5. Input transforms (paths, config validation, skills, metadata)
 * 6. Ask-mode prompt decision
 *
 * @returns A discriminated union that the agent translates to its SDK format
 */
/** Whether anyone can answer a prompt in this session (`PreToolUseInput.canAsk`; unset: someone can). */
function canAskPerson(ctx: PreToolUseInput): boolean {
  try {
    return ctx.canAsk ? ctx.canAsk() : true;
  } catch {
    return false;
  }
}

function withPermissionModeContext(reason: string, sessionId: string, effectiveMode: PermissionMode): string {
  if (reason.includes('Effective mode:')) return reason;

  const diagnostics = getPermissionModeDiagnostics(sessionId);
  const modeDisplayName = PERMISSION_MODE_CONFIG[effectiveMode]?.displayName ?? effectiveMode;
  return [
    reason,
    '',
    `Effective mode: ${modeDisplayName}`,
    `Last mode change: ${diagnostics.lastChangedBy} at ${diagnostics.lastChangedAt} (modeVersion=${diagnostics.modeVersion})`,
  ].join('\n');
}

/** Why a skill call is refused in a project that has the skill switched off (PRJ-08). */
export function projectSkillOffReason(slug: string): string {
  return `The skill "${slug}" is switched off for this project. It can be switched on in the project's Settings, under Tools.`;
}

export function runPreToolUseChecks(ctx: PreToolUseInput): PreToolUseCheckResult {
  // Every check below reads the path that the tool opens, and what was judged is what runs
  const input = withPlainPaths(ctx.toolName, ctx.input, ctx.workingDirectory ?? ctx.workspaceRootPath);
  const result = asJudged(checked({ ...ctx, input }), input === ctx.input ? null : input);
  // AUT-6: an agent that looks into an alarm never stands still because of a question that nobody reads at night
  return result.type === 'prompt' && asksNobody(ctx.sessionId) ? { type: 'block', reason: NOBODY_IS_ASKED } : result;
}

/** An answer that lets a call run, with the call as it was judged where the model wrote it in another way (`input`; null: it did not). */
export function asJudged(result: PreToolUseCheckResult, input: Record<string, unknown> | null): PreToolUseCheckResult {
  if (input && result.type === 'allow') return { ...result, type: 'modify', input };
  return input && result.type === 'prompt' && !result.modifiedInput ? { ...result, modifiedInput: input } : result;
}

/** For the agent. What it could not look at belongs into its report. */
export const NOBODY_IS_ASKED = 'Refused: this is not known to only read, and nobody is asked here. Do not try it again in another form. Find it out with what you may read, or write into your report what you could not look at.';

function checked(ctx: PreToolUseInput): PreToolUseCheckResult {
  if (isDevServerToolName(ctx.toolName)) return checkDevServerCall(ctx);
  if (isRunJourneysToolName(ctx.toolName)) return checkRunJourneysCall(ctx);
  if (isSaveInEditor(ctx.toolName)) return checkSaveInEditorCall(ctx);
  const own = withHandedOver(askedByRules(ctx, runChecks(ctx)), ctx);
  const result = isTransformDataToolName(ctx.toolName) && !agentScriptsRunApart() ? checkScriptCall(ctx, own) : own;
  // #342: a thread in auto mode asks the person what it would ask in a chat (Needs you, Approve or
  // Deny); it is no longer refused at once.
  if (result.type !== 'prompt' || result.promptType === 'admin_approval') return result;
  return withPromptOptions(result, ctx);
}

function ruledCall({ toolName, input, sessionId, workspaceRootPath }: PreToolUseInput): RuledCall {
  const source = askedSource(toolName, input);
  return { toolName, input, sessionId, workspaceRootPath, ...(source ? { source } : {}) };
}

/** The app's own tools that ask a connected source for what it has to read, its prompts or its tools. */
const ASK_A_SOURCE: ReadonlySet<string> = new Set(['source_list_resources', 'source_read_resource', 'source_list_prompts', 'source_get_prompt', 'source_test']);

/** The connected source that a call goes to, by a tool of its own or by one of the app or the engine, with the name of the tool; null for any other call. */
function askedSource(toolName: string, input: Record<string, unknown>): { slug: string; tool: string } | null {
  const named = (slug: unknown, tool: string) => (typeof slug === 'string' && slug.trim() ? { slug: slug.trim(), tool } : null);
  if (toolName === 'ReadMcpResourceTool' || toolName === 'ListMcpResourcesTool') return named(input.server, toolName);
  const [, server = '', ...rest] = toolName.startsWith('mcp__') ? toolName.split('__') : [];
  const tool = rest.join('__');
  if (rest.length > 0 && !BUILT_IN_MCP_SERVERS.has(server)) return { slug: server, tool };
  if (server !== 'session') return null;
  if (ASK_A_SOURCE.has(tool)) return named(input.sourceSlug, tool);
  // A prompt of a source has the name of a command
  const prompt = tool === 'run_slash_command' && typeof input.name === 'string' ? parseMcpPromptCommand(`/${input.name.trim().replace(/^\//, '')}`) : null;
  return prompt && { slug: prompt.sourceSlug, tool: 'source_get_prompt' };
}

/** What a call does, as far as the rights of a person go. */
function personCall(toolName: string, input: Record<string, unknown>): PersonCall {
  const source = askedSource(toolName, input);
  return source ? { source: source.slug, tool: source.tool, input } : { command: input.command };
}

/** To wait for before `runPreToolUseChecks`: what a person may do is asked at this moment where the call cannot be taken back. Undefined: nothing to wait for. */
export const beforeToolChecks = (sessionId: string, toolName: string, input: Record<string, unknown>): Promise<void> | undefined => rightsOfNow(sessionId, personCall(toolName, input));

/**
 * Why a call that somebody has just allowed does not run after all. They can have thought about it for hours, and the rights of whoever the turn works for
 * and the sets of rules of the chat hold at the moment in which it runs.
 */
export async function refusedMeanwhile(ctx: PreToolUseInput): Promise<string | undefined> {
  await beforeToolChecks(ctx.sessionId, ctx.toolName, ctx.input);
  return personToolRefusal(ctx.sessionId, personCall(ctx.toolName, ctx.input)) ?? refusedByRules(ruledCall(ctx));
}

/** A folder without a permissions.json. */
const NO_WORKSPACE = '/nonexistent/workspace';
/** Nothing was allowed before: what a set of rules asks for, it asks for each time. */
const NOTHING_ALLOWED: PermissionManagerLike = { isCommandWhitelisted: () => false, getBaseCommand: command => command, isDomainWhitelisted: () => false };

/**
 * CTL-6: a call that a person says yes to each time, because a set of rules of this chat says so. Every mode and every earlier "always allow" ends here; what is
 * refused stays refused, and a question that is asked anyway is asked for this one time.
 */
function askedByRules(ctx: PreToolUseInput, result: PreToolUseCheckResult): PreToolUseCheckResult {
  if (result.type !== 'allow' && result.type !== 'modify' && (result.type !== 'prompt' || result.alwaysAsk || result.promptType === 'admin_approval')) return result;
  // Judged without the workspace's own permissions.json, which an editor of the workspace can write
  const approval = approvalByRules(ruledCall(ctx), () => shouldPromptInAskMode(ctx.toolName, ctx.input, NOTHING_ALLOWED, { workspaceRootPath: NO_WORKSPACE }, ctx.plansFolderPath) !== null);
  if (!approval) return result;
  const why = approvalWords(ctx.sessionId, approval);
  if (!canAskPerson(ctx)) return { type: 'block', reason: `${why}, and nobody watches this session to answer. Leave this step to a person.` };
  if (result.type === 'prompt') return { ...result, description: `${why} · ${result.description}`, alwaysAsk: 'rules', remember: undefined, denyRule: undefined };
  const asked = forceHookPermissionPrompt(result, ctx.toolName, ctx.input, why) as Extract<PreToolUseCheckResult, { type: 'prompt' }>;
  return { ...asked, description: `${why} · ${asked.command}`, alwaysAsk: 'rules' };
}

/**
 * A call that hands over files or a folder (`handed-over.ts`) runs where each of them may be read, and asks where reading it asks. One question for
 * all of them; only the question about a single one can be remembered.
 */
function withHandedOver(result: PreToolUseCheckResult, ctx: PreToolUseInput): PreToolUseCheckResult {
  if (result.type === 'block' || result.type === 'source_activation_needed') return result;
  const [files, folders] = [filesHandedOver(ctx.toolName, ctx.input, ctx.sessionId) ?? [], foldersHandedOver(ctx.toolName, ctx.input)];
  if (files.length + folders.length === 0) return result;
  const own = getSessionPath(ctx.workspaceRootPath, ctx.sessionId);
  const places = (paths: readonly string[]) => paths.flatMap(path => placesOf(path, [own, ctx.workingDirectory ?? ctx.workspaceRootPath])
    .filter(place => isAbsolute(path) || existsSync(place)));
  const judged = [
    ...places(files).map(path => ({ path, answer: runPreToolUseChecks({ ...ctx, toolName: 'Read', input: { file_path: path } }) })),
    ...places(folders).map(path => ({ path, answer: checkFolderOfAgent(path, ctx) })),
  ];
  const refused = judged.find(({ answer }) => answer.type === 'block');
  if (refused?.answer.type === 'block') return { ...refused.answer, reason: `${refused.path}: ${refused.answer.reason}` };
  const asked = [...new Map(judged.flatMap(({ path, answer }) => (answer.type === 'prompt' ? [[path, answer] as const] : []))).entries()];
  if (asked.length === 0) return result;
  const first = asked[0]![1];
  return {
    type: 'prompt',
    promptType: 'file_write',
    description: [...(result.type === 'prompt' ? [result.description] : []), ...asked.map(([, answer]) => answer.description)].join(' · '),
    command: `${ctx.toolName.replace(/^mcp__session__/, '')}: ${asked.map(([path]) => path).join(', ')}`,
    remember: asked.length === 1 && result.type !== 'prompt' ? first.remember : undefined,
    alwaysAsk: (result.type === 'prompt' ? result.alwaysAsk : undefined) ?? first.alwaysAsk,
  };
}

/** The folder of an agent that is started: it reads and changes what is in there without a question, as this chat does in its own. */
function checkFolderOfAgent(path: string, ctx: PreToolUseInput): PreToolUseCheckResult {
  const file = { file_path: join(path, 'file') };
  const read = runPreToolUseChecks({ ...ctx, toolName: 'Read', input: file });
  if (read.type === 'block') return read;
  const violation = getFolderScopeViolation('Write', file, {
    workingDirectory: ctx.workingDirectory,
    additionalDirectories: ctx.additionalDirectories,
    workspaceRootPath: ctx.workspaceRootPath,
    allowedWritePaths: permissionsConfigCache.getMergedConfig({ workspaceRootPath: ctx.workspaceRootPath, activeSourceSlugs: ctx.activeSourceSlugs }).allowedWritePaths ?? [],
  });
  if (!violation || ctx.permissionManager.isCommandWhitelisted(folderScopeRememberKey(violation))) return { type: 'allow' };
  if (!canAskPerson(ctx)) return { type: 'block', reason: folderScopeBlockReason(violation, PERMISSION_MODE_CONFIG[getPermissionModeDiagnostics(ctx.sessionId).permissionMode].displayName) };
  return { type: 'prompt', promptType: 'file_write', description: folderScopePromptDescription(violation, 'an agent is to work there'), command: path, remember: { kind: 'command', key: folderScopeRememberKey(violation) } };
}

/**
 * The options of a permission prompt, as Claude Code's: "Yes"; "Yes, and don't ask again for: <rule>"
 * (a command's prefix, a web fetch's domain, a connector tool: saved, see `suggestAllowRule`);
 * "Yes, allow all edits during this session" on a file edit in Manual (switches to Edit
 * automatically); "Yes, and switch to auto mode" on a command in Manual or Edit automatically; "No".
 * Permanent deletion and protected paths, a connector tool's "Always ask" and Auto's own prompts
 * offer only a one-time "Yes": a broader answer would allow more than the prompt shows.
 */
function withPromptOptions(result: Extract<PreToolUseCheckResult, { type: 'prompt' }>, ctx: PreToolUseInput): PreToolUseCheckResult {
  if (result.alwaysAsk || result.byAskRule) return result;
  // The mode switches go by the session's own mode. Plan's prompts offer neither: a chat leaves
  // Plan by approving its plan.
  const mode = getPermissionModeDiagnostics(ctx.sessionId).permissionMode;
  const manual = isManualPermissionMode(mode);
  const input = expandToolPaths(ctx.toolName, ctx.input).input;
  // A plain edit prompt (its key is the folder written into): a prompt about writing outside the
  // session's folders keeps its "don't ask again this session" for that folder.
  const isEdit = FILE_WRITE_TOOLS.has(ctx.toolName) && result.promptType === 'file_write'
    && (!result.remember || (result.remember.kind === 'command' && result.remember.key.startsWith('write:')));
  const isCommand = result.promptType === 'bash' && (ctx.toolName === 'Bash' || ctx.toolName === 'Monitor');
  const rememberKey = result.remember?.kind === 'command' ? result.remember.key : null;
  const allowRule = isEdit ? null : suggestAllowRule(ctx.toolName, input, isCommand ? rememberKey : undefined);
  return {
    ...result,
    // A file edit is answered for the session by switching to Edit automatically, not by a folder key
    ...(isEdit && mode === 'ask' ? { offerAcceptEdits: true, remember: undefined } : {}),
    ...(isCommand && manual ? { offerAutoMode: true } : {}),
    ...(allowRule && !result.autoModeRisk ? { allowRule } : {}),
  };
}

/** Commands Edit automatically runs without asking inside the session's folders (Claude Code's acceptEdits). */
const ACCEPT_EDITS_COMMANDS = new Set(['mkdir', 'touch', 'mv', 'cp', 'sed']);

/**
 * Whether Edit automatically runs this call without asking: a file edit inside the session's
 * folders (working directory, extra folders, plans and data folders), or a line of `mkdir`, `touch`,
 * `mv`, `cp` and `sed` whose every path is inside them (`touch` without options or globs). Deleting
 * (`rm`, `rmdir`) always asks; anything else asks as in Manual.
 */
export function acceptsEditWithoutAsking(ctx: PreToolUseInput): boolean {
  const base = ctx.workingDirectory ?? ctx.workspaceRootPath;
  const folders = [base, ...(ctx.additionalDirectories ?? []), ctx.plansFolderPath, ctx.dataFolderPath]
    .filter((folder): folder is string => !!folder)
    .map(folder => normalizeFolderPath(folder));
  const inside = (path: string) => folders.some(folder => isPathInside(folder, normalizeFolderPath(path)));
  const input = expandToolPaths(ctx.toolName, ctx.input).input;
  if (FILE_WRITE_TOOLS.has(ctx.toolName)) {
    const raw = typeof input.file_path === 'string' ? input.file_path : typeof input.notebook_path === 'string' ? input.notebook_path : '';
    return !!raw && inside(resolve(base, raw));
  }
  if (ctx.toolName !== 'Bash' || typeof input.command !== 'string' || !input.command.trim()) return false;
  const commands = collectShellCommands(input.command);
  if (commands.length === 0) return false;
  // A word the shell would change before the command sees it (`$HOME/x`, `{a,../b}`, `$(…)`) could
  // name any folder, so it asks
  const insidePath = (word: string) => !/[$`{}]/.test(word) && (() => {
    const path = shellWordToPath(word, base);
    return !!path && inside(path);
  })();
  for (const cmd of commands) {
    // The command itself, not one under a wrapper (`sudo mkdir`, `env X=1 mv`)
    const argv = cmd.argv;
    const name = argv[0] ? commandBaseName(argv[0]) : '';
    if (!ACCEPT_EDITS_COMMANDS.has(name) || argv.length < 2) return false;
    if (name === 'touch' && argv.slice(1).some(word => word.startsWith('-') || /[*?[\]{}]/.test(word))) return false;
    const files = name === 'sed' ? sedInPlaceFiles(argv.slice(1)) : fileOperands(argv.slice(1));
    if (!files || files.length === 0 || !files.every(insidePath)) return false;
    for (const redirect of cmd.redirects) {
      if (/^\d+$/.test(redirect.target) || redirect.target.startsWith('&')) continue;
      if (!insidePath(redirect.target)) return false;
    }
  }
  return true;
}

/**
 * The file arguments of `mkdir`, `touch`, `mv` or `cp`: every word that is not an option, plus the
 * value of a `--name=value` option (`--target-directory=/etc`). `undefined` for an option this
 * cannot read (`-t/etc`), so the call asks.
 */
function fileOperands(words: readonly string[]): string[] | undefined {
  const files: string[] = [];
  let options = true;
  for (const word of words) {
    if (options && word === '--') { options = false; continue; }
    if (options && word.startsWith('-')) {
      const value = /^--[A-Za-z][A-Za-z-]*=(.*)$/.exec(word);
      if (value) { files.push(value[1]!); continue; }
      if (/^-[A-Za-z0-9]+$|^--[A-Za-z][A-Za-z-]*$/.test(word)) continue;
      return undefined;
    }
    files.push(word);
  }
  return files;
}

/** One `s` command with ordinary flags; `w`/`e` flags write a file or run a command. */
const SED_SUBSTITUTION = /^s(.)(?:\\.|(?!\1)[^\\])*\1(?:\\.|(?!\1)[^\\])*\1[gGiIpPmM0-9]*$/s;

/**
 * The files an in-place `sed` edits, when its script only substitutes (`sed -i 's/a/b/g' f`).
 * `undefined` without `-i`, for a script file (`-f`), or for a script with any other command
 * (`w`, `e`, `r` and the like write or run things), so the call asks.
 */
function sedInPlaceFiles(words: readonly string[]): string[] | undefined {
  let inPlace = false;
  const scripts: string[] = [];
  const rest: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    if (word === '-i' || /^-i[^/\\]*$/.test(word) || word === '--in-place' || /^--in-place=[^/\\]*$/.test(word)) { inPlace = true; continue; }
    if (word === '-e' || word === '--expression') { const script = words[++i]; if (script === undefined) return undefined; scripts.push(script); continue; }
    if (word.startsWith('--expression=')) { scripts.push(word.slice('--expression='.length)); continue; }
    if (word === '-E' || word === '-r' || word === '-s' || word === '-n' || word === '--regexp-extended' || word === '--separate' || word === '--quiet' || word === '--silent') continue;
    if (word.startsWith('-')) return undefined;
    rest.push(word);
  }
  if (!inPlace) return undefined;
  if (scripts.length === 0) {
    const script = rest.shift();
    if (script === undefined) return undefined;
    scripts.push(script);
  }
  const commands = scripts.flatMap(script => script.split(';').map(part => part.trim()).filter(Boolean));
  if (commands.length === 0 || !commands.every(command => SED_SUBSTITUTION.test(command))) return undefined;
  return rest;
}

/**
 * A hooks.json PreToolUse hook answered `ask` (MSH-14): a call the checks
 * allowed shows the approval card instead, in every permission mode. A block
 * stays a block, a prompt stays a prompt. Never remembered.
 */
export function forceHookPermissionPrompt(result: PreToolUseCheckResult, toolName: string, input: Record<string, unknown>, reason: string): PreToolUseCheckResult {
  if (result.type !== 'allow' && result.type !== 'modify') return result;
  const name = toolName;
  const finalInput = result.type === 'modify' ? result.input : input;
  const detail = ruleCallDetail(name, finalInput);
  return {
    type: 'prompt',
    promptType: rulePromptType(name),
    description: `${detail} (${reason})`,
    command: detail,
    reason,
    ...(result.type === 'modify' ? { modifiedInput: result.input } : {}),
  };
}

/** Prompt type for a rule's "needs approval" prompt. */
function rulePromptType(toolName: string): 'bash' | 'file_write' | 'mcp_mutation' | 'api_mutation' {
  if (toolName === 'Bash' || toolName === 'Monitor') return 'bash';
  if (FILE_WRITE_TOOLS.has(toolName)) return 'file_write';
  return apiSourceOf(toolName) === null ? 'mcp_mutation' : 'api_mutation';
}

function ruleCallDetail(toolName: string, input: Record<string, unknown>): string {
  if (typeof input.command === 'string') return input.command;
  const path = input.file_path ?? input.notebook_path;
  if (typeof path === 'string') return `${toolName}: ${path}`;
  const api = apiCallOf(toolName, input);
  return api ? `${api.source} ${api.method} ${api.path}` : toolName;
}

/**
 * `dev_server` (issue #30): starting one runs its command in a shell, so it is judged exactly as
 * that Bash command would be (permission rules, mode, Ask prompts, remembered approvals); the
 * tool's own input is kept. Listing, reading output and stopping only touch servers the session
 * started, so they are allowed.
 */
function checkDevServerCall(ctx: PreToolUseInput): PreToolUseCheckResult {
  const command = devServerStartCommand(ctx.input, ctx.workingDirectory ?? ctx.workspaceRootPath);
  if (command === null || !command.trim()) return { type: 'allow' };
  const shell = runPreToolUseChecks({ ...ctx, toolName: 'Bash', input: { command, description: `Start a dev server: ${command}` }, devServerStart: true });
  switch (shell.type) {
    case 'allow':
    case 'block':
      return shell;
    case 'modify':
      // A rewrite of the Bash input (timeouts, rtk) does not apply to the tool's input
      return shell.byRule ? { type: 'allow', byRule: shell.byRule } : { type: 'allow' };
    case 'prompt':
      return { ...shell, description: shell.alwaysAsk === 'rules' ? shell.description : `Start a dev server: ${command}`, modifiedInput: undefined };
    default:
      return { type: 'allow' };
  }
}

/**
 * `transform_data` where nothing keeps its script apart (`agentScriptsRunApart`): the script can do whatever the person can, so it is judged exactly as that
 * Bash command, beside what holds for the tool itself (`own`).
 */
function checkScriptCall(ctx: PreToolUseInput, own: PreToolUseCheckResult): PreToolUseCheckResult {
  if (own.type !== 'allow' && own.type !== 'modify' && own.type !== 'prompt') return own;
  const command = agentScriptCommand(ctx.input);
  const shell = runPreToolUseChecks({ ...ctx, toolName: 'Bash', input: { command, description: SCRIPT_CALL } });
  if (shell.type === 'block') return { ...shell, reason: `This computer has no sandbox for scripts, so transform_data counts as the command that it is. ${shell.reason}` };
  if (shell.type !== 'prompt') return own;
  return {
    ...shell,
    description: shell.alwaysAsk === 'rules' ? shell.description : `${SCRIPT_CALL}: ${command}`,
    reason: shell.reason ?? 'This computer has no sandbox for scripts, so this one can do whatever you can.',
    modifiedInput: undefined,
  };
}

const SCRIPT_CALL = 'Run a script';

/** `save_in_editor` (CLI-3) writes what the person typed into their file: judged exactly as an edit of that file, so that nothing is saved that may not be edited. */
function checkSaveInEditorCall(ctx: PreToolUseInput): PreToolUseCheckResult {
  const edit = runPreToolUseChecks({ ...ctx, toolName: 'Edit', input: asEditOfFile(ctx.input) });
  if (edit.type === 'block') return edit;
  if (edit.type === 'prompt') return { ...edit, description: edit.alwaysAsk === 'rules' ? edit.description : `Save in the editor: ${edit.command ?? ''}`, modifiedInput: undefined };
  return 'byRule' in edit && edit.byRule ? { type: 'allow', byRule: edit.byRule } : { type: 'allow' };
}

function isRunJourneysToolName(toolName: string): boolean {
  return toolName === 'run_journeys' || toolName.endsWith('__run_journeys');
}

/** The command `run_journeys` runs, as the user would type it: `npx playwright test e2e/a.spec.ts …`. */
export function runJourneysCommand(input: Record<string, unknown>): string {
  const files = Array.isArray(input.files) ? input.files.filter((f): f is string => typeof f === 'string') : [];
  const environments = Array.isArray(input.environments) ? input.environments.filter((e): e is string => typeof e === 'string') : [];
  const quoted = files.map(f => /^[A-Za-z0-9._@+/-]+$/.test(f) ? f : `'${f.replace(/'/g, `'\\''`)}'`);
  const where = environments.length ? ` (environments: ${environments.join(', ')})` : '';
  return `npx playwright test ${quoted.join(' ')}${input.update_baselines === true ? ' --update-snapshots=changed' : ''}${where ? ` # ${where.trim()}` : ''}`;
}

/** The environments a `run_journeys` call names that the project file marks as production. */
export function runJourneysProductionEnvironments(input: Record<string, unknown>, folder: string | undefined): string[] {
  const names = Array.isArray(input.environments) ? input.environments.filter((e): e is string => typeof e === 'string').map(e => e.trim()) : [];
  if (!names.length || !folder) return [];
  try {
    const environments = readBrowserProjectFile(folder).parsed.environments;
    return names.filter(name => environments.some(e => e.name === name && e.kind === 'production'));
  } catch {
    return [];
  }
}

/**
 * `run_journeys` (BRW-09) runs the project's Playwright Test, which runs the journeys' code, so it
 * is judged exactly as that Bash command would be (permission rules, mode, Ask prompts); the
 * tool's own input is kept.
 */
function checkRunJourneysCall(ctx: PreToolUseInput): PreToolUseCheckResult {
  const command = runJourneysCommand(ctx.input);
  const description = 'Rerun saved journeys with Playwright Test';
  const shell = runPreToolUseChecks({ ...ctx, toolName: 'Bash', input: { command, description } });
  if (shell.type === 'block') return shell;
  // A rerun against production asks every time, in every mode (it is never remembered).
  const production = runJourneysProductionEnvironments(ctx.input, ctx.workingDirectory ?? ctx.workspaceRootPath);
  if (production.length) {
    return {
      type: 'prompt',
      promptType: 'bash',
      description: `${description} against production (${production.join(', ')}): ${command}`,
      command,
      reason: `Production environments run only journeys tagged @smoke, but they still act on the live site.`,
    };
  }
  switch (shell.type) {
    case 'allow':
      return shell;
    case 'modify':
      return shell.byRule ? { type: 'allow', byRule: shell.byRule } : { type: 'allow' };
    case 'prompt':
      return { ...shell, description: `${description}: ${command}`, modifiedInput: undefined };
    default:
      return { type: 'allow' };
  }
}

function runChecks(ctx: PreToolUseInput): PreToolUseCheckResult {
  const {
    toolName,
    input,
    sessionId,
    permissionMode,
    workspaceRootPath,
    workspaceId,
    plansFolderPath,
    dataFolderPath,
    workingDirectory,
    activeSourceSlugs,
    allSourceSlugs,
    hasSourceActivation,
    permissionManager,
    prerequisiteManager,
    backendMetadata,
    onDebug,
  } = ctx;

  // Build permissions context for custom permissions.json rules
  const permissionsContext: PermissionsContext = {
    workspaceRootPath,
    activeSourceSlugs,
    readCommands: readCommandsOf(sessionId),
    shell: commandShellOf(ctx.shellProfile),
  };

  // Canonical mode source of truth for this session.
  // Keep incoming permissionMode only for mismatch diagnostics.
  const diagnostics = getPermissionModeDiagnostics(sessionId);
  // How a message reads never changes the mode (as in Claude Code): a question to Auto or Bypass
  // permissions once ran as Manual, so every command and browser step asked.
  const effectivePermissionMode = diagnostics.permissionMode;

  if (permissionMode !== effectivePermissionMode) {
    onDebug?.(
      `[ModeSync] sessionId=${sessionId} incomingMode=${permissionMode} effectiveMode=${effectivePermissionMode} ` +
      `modeVersion=${diagnostics.modeVersion} changedBy=${diagnostics.lastChangedBy} changedAt=${diagnostics.lastChangedAt}`
    );
  }

  // ============================================================
  // Cloud: the runner's own paths (RUN-16 step 9)
  // ============================================================
  // Before every rule, mode and prompt: no answer, "Always Allow" or rule opens them. Desktop never
  // sets the forced mode, so this is null there.
  if (cloudFileToolRefusal(toolName, input, { cwd: workingDirectory ?? workspaceRootPath, sessionId, sessionPath: getSessionPath(workspaceRootPath, sessionId) })) {
    return { type: 'block', reason: CLOUD_PATH_REFUSAL };
  }
  const notItsTemp = commandsTempRefusal(toolName, input, { cwd: workingDirectory ?? workspaceRootPath, sessionPath: getSessionPath(workspaceRootPath, sessionId) });
  if (notItsTemp) return { type: 'block', reason: notItsTemp };
  // CLI-1: whoever has the engine's token answers approvals, so the agent never sees it
  const engineOnly = engineFolderRefusal(toolName, input, workingDirectory ?? workspaceRootPath);
  if (engineOnly) return { type: 'block', reason: engineOnly };
  // What only the workspace's owner may change (its sources, scheduled tasks, permissions) stays theirs
  // when somebody else asks the agent for it (#1116)
  const ownersOnly = ownerSettingsRefusal(toolName, input, { cwd: workingDirectory ?? workspaceRootPath, workspaceRootPath, sessionId });
  if (ownersOnly) return { type: 'block', reason: ownersOnly };
  // AUT-7: the goal of a workstream and the money of its threads change on a page, by a person
  const appsOwn = appRecordsRefusal(toolName, input, { cwd: workingDirectory ?? workspaceRootPath, workspaceRootPath, sessionId });
  if (appsOwn) return { type: 'block', reason: appsOwn };
  // SHW-4: somebody with whom this chat is shared alone asks, and has nothing else of the workspace, in every mode
  const notForReaders = sharedChatRefusal(toolName, input, { sessionId, cwd: workingDirectory ?? workspaceRootPath });
  if (notForReaders) {
    onDebug?.(`Shared chat: blocking ${toolName}`);
    return { type: 'block', reason: notForReaders };
  }
  // CTL-3: what whoever the turn works for may not do themselves, in every mode
  const notTheirs = personToolRefusal(sessionId, personCall(toolName, input));
  if (notTheirs) {
    onDebug?.(`Person's rights: blocking ${toolName}`);
    return { type: 'block', reason: notTheirs };
  }
  // CTL-6: what the sets of rules of this chat leave out, in every mode
  const ruledOut = refusedByRules(ruledCall(ctx));
  if (ruledOut) {
    onDebug?.(`Sets of rules: blocking ${toolName}`);
    return { type: 'block', reason: ruledOut };
  }

  // ============================================================
  // 0. PERMISSION RULES: deny (issue #13)
  // ============================================================
  // Judged on the agent's own input with `~` expanded, in every mode.
  const ruleContext = { workingDirectory: workingDirectory ?? workspaceRootPath, workspaceRootPath };
  let ruleDecision: PermissionRuleDecision | null = null;
  try {
    const rules = permissionsConfigCache.getMergedConfig(permissionsContext).rules ?? [];
    // THR-22: a thread's Thread approvals come after the person's own rules (theirs still win).
    const threadGrant = isThreadSession(sessionId) ? getThreadApprovals(sessionId) : undefined;
    const allRules = threadGrant ? [...rules, ...threadApprovalRules(threadGrant)] : rules;
    ruleDecision = evaluatePermissionRules(toolName, expandToolPaths(toolName, input).input, allRules, ruleContext);
    // CLI-7: what a chat may not run here it may not have run on the person's own computer either
    const there = computerCommand(toolName, input);
    if (there !== null && ruleDecision?.effect !== 'deny') {
      const asCommand = evaluatePermissionRules('Bash', { command: there }, allRules, ruleContext);
      if (asCommand?.effect === 'deny') ruleDecision = asCommand;
    }
    // What somebody closed of a source is not read through the app's own tools either
    const source = askedSource(toolName, input);
    if (source && !toolName.startsWith(`mcp__${source.slug}__`) && ruleDecision?.effect !== 'deny') {
      const asItsTool = evaluatePermissionRules(`mcp__${source.slug}__${source.tool}`, {}, allRules, ruleContext);
      if (asItsTool?.effect === 'deny') ruleDecision = asItsTool;
    }
  } catch (error) {
    onDebug?.(`Permission rules not evaluated: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (ruleDecision?.effect === 'deny') {
    onDebug?.(`Permission rule denies ${toolName}`);
    return { type: 'block', reason: permissionRuleBlockReason(ruleDecision, toolName) };
  }

  // ============================================================
  // 1. PERMISSION MODE CHECK
  // ============================================================
  const modeResult = shouldAllowToolInMode(
    toolName,
    input,
    effectivePermissionMode,
    { plansFolderPath, dataFolderPath, permissionsContext, triesOnScreen: sessionTriesOut(sessionId) === 'windows' }
  );
  // An allow rule lets a connector tool run in Explore, like allowedMcpPatterns does.
  const connectorAllowedByRule = ruleDecision?.effect === 'allow'
    && (ruleDecision.capability === 'mcp' || ruleDecision.capability === 'api');

  // Plan asks instead of refusing, as Claude Code's plan mode does: a call it does not run by
  // itself (a command off the read-only list, a connector change, a read outside the folders)
  // asks the person, unless nobody can answer. Source edits stay refused until the plan is
  // approved. It used to refuse them all, so "do the tests pass?" ended at "`npm test` is not in
  // the read-only allowlist" (found in the app).
  const planAsks = effectivePermissionMode === 'safe' && canAskPerson(ctx);
  let planPrompt = false;
  if (!modeResult.allowed && !connectorAllowedByRule) {
    if (planAsks && !FILE_WRITE_TOOLS.has(toolName)) {
      planPrompt = true;
      onDebug?.(`Plan: ${toolName} asks first — ${modeResult.reason}`);
    } else {
      const reasonWithContext = withPermissionModeContext(modeResult.reason, sessionId, effectivePermissionMode);
      onDebug?.(`Permission mode ${effectivePermissionMode}: blocking ${toolName} — ${reasonWithContext}`);
      return { type: 'block', reason: reasonWithContext };
    }
  }

  // ============================================================
  // 1b. CUSTOM AGENT TOOLS (E9-7: the selected agent's tools / deny list)
  // ============================================================
  const agentToolDecision = evaluateAgentToolPolicy(getSessionAgentToolPolicy(sessionId), toolName);
  if (agentToolDecision.type === 'block') {
    onDebug?.(`Custom agent: blocking ${toolName} — ${agentToolDecision.reason}`);
    return { type: 'block', reason: agentToolDecision.reason };
  }

  // ============================================================
  // 1c. MODE (MSH-01): the tool's group must be one of the session mode's groups, and an
  // edit must match the mode's fileRegex. Independent of the permission level above.
  // ============================================================
  const modeDecision = evaluateSessionModeToolUse(sessionId, toolName, expandToolPaths(toolName, input).input, {
    workingDirectory: workingDirectory ?? workspaceRootPath,
    plansFolderPath,
    sessionFolderPath: getSessionPath(workspaceRootPath, sessionId),
    projectRoot: resolveNexgileProjectRoot({ workspaceRootPath, workingDirectory }),
    mcpServerNames: (slug) => mcpServerNamesOf(workspaceRootPath, slug),
    devServerStart: ctx.devServerStart,
  });
  if (modeDecision.type === 'block') {
    onDebug?.(`Mode: blocking ${toolName} — ${modeDecision.reason}`);
    return { type: 'block', reason: modeDecision.reason };
  }
  // A sub-task past its mode's turn limit (maxTurns) is being stopped: nothing more runs
  if (isDelegatedTurnCapReached(sessionId)) {
    onDebug?.(`Mode: blocking ${toolName} — the sub-task reached its turn limit`);
    return { type: 'block', reason: TURN_CAP_TOOL_REFUSAL };
  }
  // The browser per mode (Coding Agent): the mouse at a point and request mocking only in the
  // modes that test an app, mocking never in a thread
  const isBrowserTool = toolName === 'browser_tool' || toolName.endsWith('__browser_tool');
  if (isBrowserTool) {
    const browserRefusal = browserCommandRefusal(getSessionMode(sessionId), browserCommandNames(input.command), isThreadSession(sessionId));
    if (browserRefusal) {
      onDebug?.(`Mode: blocking ${toolName} — ${browserRefusal}`);
      return { type: 'block', reason: browserRefusal };
    }
  }

  // ============================================================
  // 1d. THREADS (THR-16): a thread never merges a pull request on its own. `gh pr merge` runs only
  // within an hour of the person's Merge it on that PR; any other way to merge, on any host, never does.
  // ============================================================
  const ofSource = isThreadSession(sessionId) ? personCall(toolName, input) : undefined;
  const toolMergeRefusal = ofSource?.source !== undefined ? threadToolMergeRefusal(ofSource.tool ?? '', input) : undefined;
  if (toolMergeRefusal) {
    onDebug?.(`Thread: blocking ${toolName} — ${toolMergeRefusal}`);
    return { type: 'block', reason: toolMergeRefusal };
  }
  if (isThreadSession(sessionId) && typeof input.command === 'string') {
    const mergeRefusal = threadMergeRefusal(input.command, getThreadMergeGrant(sessionId), Date.now());
    if (mergeRefusal) {
      onDebug?.(`Thread: blocking ${toolName} — ${mergeRefusal}`);
      return { type: 'block', reason: mergeRefusal };
    }
    // A process a thread leaves in the background outlives it: servers go through dev_server.
    const backgroundRefusal = /^(?:bash|monitor)$/i.test(toolName)
      ? threadBackgroundRefusal(input.command, !!getSessionScopedToolCallbacks(sessionId!)?.devServerFns)
      : undefined;
    if (backgroundRefusal) {
      onDebug?.(`Thread: blocking ${toolName} — background process`);
      return { type: 'block', reason: backgroundRefusal };
    }
  }

  // ============================================================
  // 1d'. THREADS (THR-13): a thread reads, lists and searches only its own folders, those the
  // person allowed it to read, and the app's own; a folder it asked for and was not allowed (its
  // request waits, or was denied) is used by no tool and no command.
  // ============================================================
  const folderAccess = isThreadSession(sessionId) ? getThreadFolderAccess(sessionId) : undefined;
  if (folderAccess) {
    const base = workingDirectory ?? workspaceRootPath;
    const absolute = (path: string, cwd = base) => resolve(cwd, expandPath(path, cwd));
    const named = typeof input.command === 'string' ? shellPathArguments(input.command, base).map(({ path, cwd, program }) => ({ path: absolute(path, cwd), program })) : [];
    const folderRefusal = threadFolderRefusal(toolName, expandToolPaths(toolName, input).input, folderAccess, (path) => absolute(path), named);
    if (folderRefusal) {
      onDebug?.(`Thread: blocking ${toolName} — ${folderRefusal}`);
      return { type: 'block', reason: folderRefusal };
    }
  }

  // ============================================================
  // 1d''. THE PLACES OF ONE PIECE OF WORK (RPO-7.2): a session that works on one area of a long
  // recovery run reads that area only, and has no tool that reaches further.
  // ============================================================
  const readScope = getSessionReadScope(sessionId);
  if (readScope) {
    const scopeRefusal = readScopeRefusal(toolName, expandToolPaths(toolName, input).input, readScope, expandPath(workingDirectory ?? workspaceRootPath));
    if (scopeRefusal) {
      onDebug?.(`Read scope: blocking ${toolName}`);
      return { type: 'block', reason: scopeRefusal };
    }
  }

  // ============================================================
  // 1d'''. A HELPER OF AN ANSWER (LIV-3): it only reads, with the tools it was given, and has no other.
  // ============================================================
  const helper = getSessionAsHelper(sessionId);
  if (helper) {
    const refusal = helperToolRefusal(toolName, helper);
    if (refusal) {
      onDebug?.(`Helper: blocking ${toolName}`);
      return { type: 'block', reason: refusal };
    }
  }

  // ============================================================
  // 1e. MODE SWITCH AND DELEGATION APPROVAL (MSH-07, as in the Coding Agent): switch_mode,
  // new_task and new_parallel_tasks ask in Explore, Ask and Guarded unless "Always allow mode
  // switch" / "Always allow sub-tasks" is on, and run at once in Execute.
  // ============================================================
  const delegationPrompt = delegationToolKind(toolName)
    ? delegationApprovalPrompt(toolName, input, effectivePermissionMode, key => permissionManager.isCommandWhitelisted(key), {
        autoApprovals: getDelegationAutoApprovals(),
        threadSession: isThreadSession(sessionId),
      })
    : null;
  if (delegationPrompt) {
    onDebug?.(`Mode switch / delegation: asking before ${toolName}`);
    return { type: 'prompt', ...delegationPrompt };
  }

  // ============================================================
  // 1f. THE PERSON'S OWN COMPUTER (CLI-7): a change of a file there asks here, in every mode but Bypass
  // permissions; a command asks at the computer each time, so it does not ask here once more.
  // ============================================================
  const computerPrompt = computerApprovalPrompt(toolName, input, effectivePermissionMode, key => permissionManager.isCommandWhitelisted(key));
  if (computerPrompt) {
    onDebug?.(`Own computer: asking before ${toolName}`);
    return { type: 'prompt', ...computerPrompt };
  }
  const isDecided = isDecidedForComputer(toolName);
  if (isDecided) planPrompt = false;

  // ============================================================
  // 2. SOURCE BLOCKING (inactive MCP sources)
  // ============================================================
  if (toolName.startsWith('mcp__')) {
    const parts = toolName.split('__');
    const serverName = parts[1];
    if (parts.length >= 3 && serverName && !BUILT_IN_MCP_SERVERS.has(serverName)) {
      const isActive = activeSourceSlugs.includes(serverName);
      if (!isActive) {
        const sourceExists = allSourceSlugs.includes(serverName);
        onDebug?.(`Source "${serverName}" not active (exists=${sourceExists}, hasActivation=${hasSourceActivation})`);
        return {
          type: 'source_activation_needed',
          sourceSlug: serverName,
          sourceExists,
        };
      }
    }
  }

  // ============================================================
  // 3. PREREQUISITE CHECK (guide.md before source tools)
  // ============================================================
  if (prerequisiteManager) {
    // A shell read of a guide or skill file (cat, head, sed -n) counts like the Read tool.
    // Pi's `bash` tool arrives here as "Bash" too (PI_TOOL_NAME_MAP).
    const prereqResult = toolName === 'Bash'
      ? prerequisiteManager.checkBashPrerequisites(typeof input.command === 'string' ? input.command : '')
      : prerequisiteManager.checkPrerequisites(toolName);
    if (!prereqResult.allowed) {
      return { type: 'block', reason: prereqResult.blockReason!, source: 'prerequisite' };
    }
  }

  // ============================================================
  // 3b. SPEC APPROVAL GATES (E5-2): no spec document past an unapproved phase
  // ============================================================
  const planReviewRefusal = getSessionScopedToolCallbacks(sessionId)?.checkPlanReviewToolUseFn?.(
    toolName, expandToolPaths(toolName, input).input,
  );
  if (planReviewRefusal) return { type: 'block', reason: planReviewRefusal };
  const specGate = checkSpecWriteGate(toolName, input, workingDirectory || workspaceRootPath);
  if (specGate.blocked) {
    onDebug?.(`Spec gate: blocking ${toolName} — ${specGate.reason}`);
    return { type: 'block', reason: specGate.reason };
  }

  // ============================================================
  // 4. CALL_LLM / SPAWN_SESSION INTERCEPTION
  // ============================================================
  if (toolName === 'mcp__session__call_llm') {
    return { type: 'call_llm_intercept', input };
  }
  if (toolName === 'mcp__session__spawn_session') {
    return { type: 'spawn_session_intercept', input };
  }

  // ============================================================
  // 5. INPUT TRANSFORMS
  // ============================================================
  let currentInput = input;
  let wasModified = false;

  // 5a. Path expansion
  const pathResult = expandToolPaths(toolName, currentInput, onDebug);
  if (pathResult.modified) {
    currentInput = pathResult.input;
    wasModified = true;
  }

  // 5a2. Agent ignore files (.nexgileignore, the global nexgileignore, agentIgnoreFiles):
  // block file tools on ignored paths, searches inside ignored folders, and Bash
  // commands that name an ignored path (best-effort). Never fails the pipeline.
  try {
    const ignoreBlock = checkToolAgainstAgentIgnore(toolName, currentInput, { workspaceRootPath, workingDirectory });
    if (ignoreBlock) {
      onDebug?.(`Agent ignore: blocking ${toolName} on ${ignoreBlock.match.relativePath} (${ignoreBlock.match.source}: ${ignoreBlock.match.pattern})`);
      return { type: 'block', reason: ignoreBlock.reason };
    }
  } catch (error) {
    onDebug?.(`Agent ignore check failed: ${error instanceof Error ? error.message : String(error)}`);
  }

  // 5a3. A file that is not UTF-8 would lose its characters in Claude's own Edit and Write
  const charsetBlock = ctx.fileToolsWriteUtf8 ? charsetBlockReason(toolName, currentInput, workingDirectory) : null;
  if (charsetBlock) return { type: 'block', reason: charsetBlock };

  // 5b. Config-domain Bash guard (block direct labels/automations path operations unless using craft-agent)
  if (FEATURE_FLAGS.craftAgentsCli && toolName === 'Bash') {
    const configDomainBashRedirect = getConfigDomainBashRedirect(currentInput, workspaceRootPath, workingDirectory);
    if (configDomainBashRedirect) {
      return { type: 'block', reason: configDomainBashRedirect.message };
    }
  }

  // 5c. Config file validation
  const configResult = validateConfigWrite(toolName, currentInput, workspaceRootPath, onDebug);
  if (!configResult.valid) {
    return { type: 'block', reason: configResult.error! };
  }

  // 5c2. Not over what somebody else wrote there since this session read it
  const takesAway = ctx.prerequisiteManager?.settings?.refusal(toolName, currentInput, workingDirectory);
  if (takesAway) return { type: 'block', reason: takesAway };

  // 5d. Config file CLI redirect (labels + automations)
  if (FEATURE_FLAGS.craftAgentsCli) {
    const cliRedirect = getConfigCliRedirect(toolName, currentInput, workspaceRootPath, workingDirectory);
    if (cliRedirect) {
      return { type: 'block', reason: cliRedirect.message };
    }
  }

  // 5e. Skill qualification. A skill switched off for the session's project (PRJ-08) is refused,
  // even when the agent names it from memory.
  if (toolName === 'Skill' && ctx.isSkillAllowed && typeof currentInput.skill === 'string') {
    const slug = skillSwitchKey(currentInput.skill);
    if (slug && !ctx.isSkillAllowed(slug)) {
      // A skill limited to other modes (SKL-09) says so; otherwise it is the project's choice
      const modeReason = ctx.skillRefusal?.(slug);
      onDebug?.(modeReason ? `Skill "${slug}" is not available in this mode` : `Skill "${slug}" is switched off for this project`);
      return { type: 'block', reason: modeReason ?? projectSkillOffReason(slug) };
    }
  }
  if (toolName === 'Skill') {
    const skillResult = qualifySkillName(
      currentInput,
      workspaceId,
      workspaceRootPath,
      workingDirectory,
      onDebug
    );
    if (skillResult.modified) {
      currentInput = skillResult.input;
      wasModified = true;
    }
  }

  // 5f. Metadata stripping
  const metadataResult = stripToolMetadata(toolName, currentInput, onDebug);
  if (metadataResult.modified) {
    const serverName = toolName.startsWith('mcp__') ? toolName.split('__')[1] : undefined;
    const keepIntent = ctx.keepSourceToolIntent && serverName && activeSourceSlugs.includes(serverName) && '_intent' in currentInput;
    currentInput = keepIntent ? { ...metadataResult.input, _intent: currentInput._intent } : metadataResult.input;
    wasModified = true;
  }

  // 5g. RTK Bash rewrite (last input transform — flows into both 'modify' and 'prompt' results).
  // Permission decisions above and the ask-mode prompt below operate on the
  // ORIGINAL `input` parameter, so the LLM still believes it ran the original
  // command and our permission system gates the original command — only the
  // SDK's actual execution sees the rewritten form.
  // rtk rewrites commands for a POSIX shell; PowerShell, cmd and WSL profiles run them as written.
  const posixShell = !ctx.shellProfile || ctx.shellProfile.profile.family === 'posix';
  if (posixShell && ctx.rtkContext?.enabled && ctx.rtkContext.path) {
    const rtkResult = rewriteBashWithRtk(
      toolName,
      currentInput,
      ctx.rtkContext.path,
      ctx.rtkContext.exclude,
      onDebug,
      ctx.rtkContext.timeoutMs,
    );
    if (rtkResult.modified) {
      currentInput = rtkResult.input;
      wasModified = true;
    }
  }

  // 5g2. Terminal command timeout (KR-44): cap the Bash call's own `timeout` at the setting, so
  // the backend's shell tool stops it there. Like rtk, it only changes what runs, not what the
  // permission checks see.
  const timeoutResult = applyCommandTimeout(toolName, currentInput, ctx.commandTimeout, onDebug);
  if (timeoutResult.modified) {
    currentInput = timeoutResult.input;
    wasModified = true;
  }

  // 5g3. Default terminal profile (#32, Claude): the Bash tool's host shell starts the profile's
  // shell with the command. Last, so rtk and the permission checks above see the agent's command.
  if (ctx.shellProfile?.wrapBash && toolName === 'Bash' && typeof currentInput.command === 'string') {
    const wrapped = wrapCommandForBashHost(ctx.shellProfile.profile, currentInput.command, ctx.shellProfile.platform ?? process.platform);
    if (wrapped !== null) {
      onDebug?.(`Shell profile ${ctx.shellProfile.profile.id}: running Bash through ${ctx.shellProfile.profile.path}`);
      currentInput = { ...currentInput, command: wrapped };
      wasModified = true;
    }
  }

  // 5g4. Variables hooks keep for the agent's commands (CLAUDE_ENV_FILE, Claude): the command
  // runs the session's files first, as Claude Code does. Outermost, so a profile's shell
  // started by the bash host inherits them too.
  if (ctx.hookEnvDir && (toolName === 'Bash' || toolName === 'Monitor') && typeof currentInput.command === 'string') {
    const withEnv = withHookEnv(currentInput.command, ctx.hookEnvDir, ctx.shellProfile?.platform ?? process.platform);
    if (withEnv !== currentInput.command) {
      onDebug?.(`Hook variables: ${toolName} runs the session's hook env files first`);
      currentInput = { ...currentInput, command: withEnv };
      wasModified = true;
    }
  }
  // 5g5. The same for what a command must not inherit: secrets that a set of rules took away (CTL-6), and a variable of the program itself (MCH-11)
  if (ctx.variablesTakenAway?.length && (toolName === 'Bash' || toolName === 'Monitor') && typeof currentInput.command === 'string') {
    currentInput = { ...currentInput, command: withoutVariables(currentInput.command, ctx.variablesTakenAway) };
    wasModified = true;
  }

  // ============================================================
  // 5h. ALWAYS-ASK CLASS (issue #12): permanent deletion and protected paths
  // ============================================================
  // Every mode, before any remembered "Always Allow" or allow rule can skip it.
  // Judged on the agent's own input (an rtk rewrite only changes how it runs).
  const alwaysAsk = getAlwaysAskMatch(toolName, expandToolPaths(toolName, input).input, {
    workingDirectory: workingDirectory ?? workspaceRootPath,
    workspaceRootPath,
  });
  const leftToMode = (alwaysAsk?.kind === 'protected_path' && effectivePermissionMode === 'guarded')
    || ((alwaysAsk?.kind === 'protected_path' || alwaysAsk?.kind === 'own_rights') && effectivePermissionMode === 'allow-all');
  // #347: a thread deleting only what it made itself (untracked files in its own worktree, its own
  // temp files) is not asked; the line is still checked below like any other.
  const ownCleanup = alwaysAsk?.kind === 'deletion' && effectivePermissionMode !== 'safe'
    && (toolName === 'Bash' || toolName === 'Monitor') && isThreadSession(sessionId)
    && threadOwnCleanup(String(input.command ?? ''), getThreadApprovals(sessionId), {
      workingDirectory: workingDirectory ?? workspaceRootPath,
      protectedFolders: [resolveConfigDir(), workspaceRootPath],
      installFolders: isOwnContainer() ? installFolders(homedir()) : [],
    });
  if (ownCleanup) onDebug?.(`Always-ask (deletion) skipped: the thread deletes only what it made (${toolName})`);
  if (alwaysAsk && !leftToMode && !ownCleanup) {
    if (effectivePermissionMode === 'safe' && !planAsks) {
      const reason = alwaysAskBlockReason(alwaysAsk, PERMISSION_MODE_CONFIG.safe.displayName);
      onDebug?.(`Always-ask (${alwaysAsk.kind}) blocked in Explore: ${toolName}`);
      return { type: 'block', reason: withPermissionModeContext(reason, sessionId, effectivePermissionMode) };
    }
    onDebug?.(`Always-ask (${alwaysAsk.kind}): prompting for ${toolName}`);
    const isShell = toolName === 'Bash' || toolName === 'Monitor';
    return {
      type: 'prompt',
      promptType: isShell ? 'bash' : FILE_WRITE_TOOLS.has(toolName) ? 'file_write' : 'mcp_mutation',
      description: alwaysAskPromptDescription(alwaysAsk),
      command: isShell ? String(input.command ?? '') : FILE_WRITE_TOOLS.has(toolName) ? (alwaysAsk.targets[0] ?? toolName) : toolName,
      modifiedInput: wasModified ? currentInput : undefined,
      alwaysAsk: alwaysAsk.kind,
    };
  }

  // ============================================================
  // 5i. PERMISSION RULES: ask / allow (issue #13)
  // ============================================================
  if (ruleDecision?.effect === 'ask') {
    if (effectivePermissionMode === 'safe' && !planAsks) {
      const reason = permissionRuleAskBlockReason(ruleDecision, toolName, PERMISSION_MODE_CONFIG.safe.displayName);
      return { type: 'block', reason: withPermissionModeContext(reason, sessionId, effectivePermissionMode) };
    }
    onDebug?.(`Permission rule asks for ${toolName}`);
    const promptType = rulePromptType(toolName);
    const detail = ruleCallDetail(toolName, input);
    return {
      type: 'prompt',
      promptType,
      description: permissionRulePromptDescription(ruleDecision, detail),
      command: promptType === 'bash' ? String(input.command ?? '') : detail,
      modifiedInput: wasModified ? currentInput : undefined,
      byAskRule: true,
    };
  }
  const broadRuleDroppedByAuto = effectivePermissionMode === 'guarded' && ruleDecision?.effect === 'allow'
    && ruleDecision.capability === 'shell' && isArbitraryExecutionShellRule(ruleDecision.rule.rule.match);
  if (broadRuleDroppedByAuto) onDebug?.(`Auto mode: the broad rule "${ruleDecision!.rule.rule.match}" approves nothing by itself; the reviewer decides`);
  // A shell rule answers what the permission level would ask, as in Claude Code, not whether the folder is trusted (5j)
  // or the command stays in the connected folders (5k): "don't ask again for: touch *" was said of one folder's files,
  // and it let `touch` write anywhere, and `npm test` run the scripts of any folder opened later. A thread's approvals
  // are its own, and its folder access is checked above.
  const shellRule = ruleDecision?.effect === 'allow' && ruleDecision.capability === 'shell' && !broadRuleDroppedByAuto
    && !isThreadSession(sessionId) ? ruleDecision.rule.rule : null;
  const allowedByRule = (): PreToolUseCheckResult => {
    const byRule = `${ruleDecision!.rule.rule.effect} ${ruleDecision!.rule.rule.capability} "${ruleDecision!.rule.rule.match}"`;
    onDebug?.(`Permission rule allows ${toolName} (${byRule})`);
    return wasModified ? { type: 'modify', input: currentInput, byRule } : { type: 'allow', byRule };
  };
  if (ruleDecision?.effect === 'allow' && !broadRuleDroppedByAuto && !shellRule) return allowedByRule();

  // ============================================================
  // 5j. WORKSPACE TRUST (issue #15, KR-130)
  // ============================================================
  // Until the session's folder is trusted, shell commands that are not read-only ask,
  // also in Guarded and Execute, and where a saved rule allows them (Ask asks anyway; Explore blocks them at step 1).
  const isShellTool = toolName === 'Bash' || (toolName === 'Monitor' && typeof input.command === 'string');
  // Reading with Git is not only reading where the folder brought Git settings that start a program: it asks in every mode
  const gitProgram = isShellTool ? gitProgramOfCommand(String(input.command ?? ''), workingDirectory ?? workspaceRootPath) : null;
  if (gitProgram) {
    const command = String(input.command ?? '');
    const why = `Git would use settings that came with an untrusted folder and can start a program (${gitProgram})`;
    const rememberKey = getBashRememberKey(command);
    if (!(rememberKey && permissionManager.isCommandWhitelisted(rememberKey))) {
      onDebug?.(`${why}: ${command}`);
      if (effectivePermissionMode === 'safe' && !planAsks) return { type: 'block', reason: withPermissionModeContext(`${why}.`, sessionId, effectivePermissionMode) };
      return {
        type: 'prompt',
        promptType: 'bash',
        description: `${why} · ${command}`,
        command,
        modifiedInput: wasModified ? currentInput : undefined,
        remember: rememberKey ? { kind: 'command', key: rememberKey } : undefined,
      };
    }
  }
  if (isShellTool && (effectivePermissionMode === 'guarded' || effectivePermissionMode === 'allow-all' || shellRule)
    && workingDirectory && !isFolderTrusted(workingDirectory)) {
    const command = String(input.command ?? '');
    const readOnly = isReadOnlyBashCommandWithConfig(command, permissionsConfigCache.getMergedConfig(permissionsContext));
    const rememberKey = getBashRememberKey(command);
    if (!readOnly && !(rememberKey && permissionManager.isCommandWhitelisted(rememberKey))) {
      onDebug?.(`Untrusted folder ${workingDirectory}: asking before ${command}`);
      return {
        type: 'prompt',
        promptType: 'bash',
        description: `Untrusted folder${mayFolderBeTrusted(workingDirectory) ? ' (trust it to run commands without asking)' : ''} · ${command}`,
        command,
        modifiedInput: wasModified ? currentInput : undefined,
        remember: rememberKey ? { kind: 'command', key: rememberKey } : undefined,
      };
    }
  }

  // ============================================================
  // 5k. FOLDER CONFINEMENT (issue #15, CW-41)
  // ============================================================
  // Reads and writes outside the connected folders ask, in every mode (Plan refuses them only
  // where nobody can answer).
  const scope = getFolderScopeViolation(toolName, expandToolPaths(toolName, input).input, {
    workingDirectory,
    additionalDirectories: ctx.additionalDirectories,
    workspaceRootPath,
    plansFolderPath,
    dataFolderPath,
    allowedWritePaths: permissionsConfigCache.getMergedConfig(permissionsContext).allowedWritePaths ?? [],
    readableFolders: folderAccess?.read,
  });
  if (scope && !permissionManager.isCommandWhitelisted(folderScopeRememberKey(scope)) && !(shellRule && ruleNamesPaths(shellRule, scope.paths))) {
    if (effectivePermissionMode === 'safe' && !planAsks) {
      const reason = folderScopeBlockReason(scope, PERMISSION_MODE_CONFIG.safe.displayName);
      return { type: 'block', reason: withPermissionModeContext(reason, sessionId, effectivePermissionMode) };
    }
    const detail = ruleCallDetail(toolName, input);
    // Ask mode may prompt for this call anyway (so may Plan, for a call it does not run by itself):
    // one prompt, saying both.
    const askPrompt = isManualPermissionMode(effectivePermissionMode) || planPrompt
      ? shouldPromptInAskMode(toolName, input, permissionManager, permissionsContext, plansFolderPath, onDebug)
      : null;
    onDebug?.(`Outside the connected folders (${scope.access}): ${scope.paths.join(', ')}`);
    if (askPrompt && askPrompt.promptType !== 'admin_approval') {
      return {
        type: 'prompt',
        promptType: askPrompt.promptType,
        description: folderScopePromptDescription(scope, askPrompt.description),
        command: askPrompt.command,
        modifiedInput: wasModified ? currentInput : undefined,
        // "Always Allow" covers both checks, or neither when Ask mode would not remember this call.
        remember: askPrompt.remember?.kind === 'command'
          ? { kind: 'command', key: folderScopeRememberKey(scope), alsoKeys: [askPrompt.remember.key] }
          : undefined,
      };
    }
    if (!askPrompt) {
      return {
        type: 'prompt',
        promptType: isShellTool ? 'bash' : 'file_write',
        description: folderScopePromptDescription(scope, detail),
        command: isShellTool ? String(input.command ?? '') : scope.paths[0] ?? detail,
        modifiedInput: wasModified ? currentInput : undefined,
        remember: { kind: 'command', key: folderScopeRememberKey(scope) },
      };
    }
  }

  if (shellRule) return allowedByRule();

  // ============================================================
  // 6. ASK MODE PROMPT DECISION
  // ============================================================
  // The selected custom agent's `permissions.allow` skips the Ask-mode prompt (never an admin prompt).
  // Edit automatically: file edits and file commands inside the session's folders run without asking.
  const acceptedEdit = effectivePermissionMode === 'accept-edits' && acceptsEditWithoutAsking(ctx);
  if (acceptedEdit) onDebug?.(`Edit automatically: ${toolName} runs without asking`);
  // A call Plan does not run by itself asks as it would in Manual; one Manual has no prompt for
  // (an Agent with `isolation`, a tool no rule knows) asks too, unless the person allowed it for
  // the session. Computer use asks per app itself.
  if (planPrompt) {
    const promptInfo = shouldPromptInAskMode(toolName, input, permissionManager, permissionsContext, plansFolderPath, onDebug);
    if (promptInfo) {
      return {
        type: 'prompt',
        promptType: promptInfo.promptType,
        description: promptInfo.description,
        command: promptInfo.command,
        modifiedInput: wasModified ? currentInput : undefined,
        remember: promptInfo.remember,
      };
    }
    const shellDecided = toolName === 'Bash' || toolName === 'Monitor';
    if (!shellDecided && !isComputerUseToolName(toolName) && !permissionManager.isCommandWhitelisted(toolName)) {
      const promptType = rulePromptType(toolName);
      const detail = ruleCallDetail(toolName, input);
      return {
        type: 'prompt',
        promptType,
        description: detail.startsWith(toolName) ? detail : `${toolName}: ${detail}`,
        command: promptType === 'bash' ? String(input.command ?? '') : detail,
        modifiedInput: wasModified ? currentInput : undefined,
        remember: { kind: 'command', key: toolName },
      };
    }
  } else if (isManualPermissionMode(effectivePermissionMode) && !acceptedEdit && !isDecided) {
    // Browser steps (Coding Agent `browserApproval`): run unasked in the testing modes; elsewhere a
    // step that acts on the page asks; JavaScript in the page asks in every mode
    const browserPrompt = browserAskPrompt(
      getSessionMode(sessionId).slug,
      toolName,
      browserCommandNames(input.command),
      ((command) => Array.isArray(command) ? command.join(' ') : command)(normalizeBrowserCommand(input.command)),
      key => permissionManager.isCommandWhitelisted(key),
    );
    if (browserPrompt && agentToolDecision.type !== 'auto_allow') {
      return { type: 'prompt', ...browserPrompt, modifiedInput: wasModified ? currentInput : undefined };
    }
    const promptInfo = shouldPromptInAskMode(
      toolName,
      input, // Use original input for permission decisions (before stripping)
      permissionManager,
      permissionsContext,
      plansFolderPath,
      onDebug,
    );
    if (promptInfo && agentToolDecision.type === 'auto_allow' && promptInfo.promptType !== 'admin_approval') {
      onDebug?.(`Custom agent: ${toolName} runs without a prompt (allowed by the agent's permissions)`);
    } else if (promptInfo) {
      const adminWrappedInput =
        promptInfo.promptType === 'admin_approval' &&
        promptInfo.command &&
        typeof currentInput.command === 'string' &&
        process.platform === 'darwin'
          ? { ...currentInput, command: wrapCommandForMacAdminPrompt(promptInfo.command) }
          : undefined;

      return {
        type: 'prompt',
        promptType: promptInfo.promptType,
        description: promptInfo.description,
        command: promptInfo.command,
        modifiedInput: adminWrappedInput ?? (wasModified ? currentInput : undefined),
        appName: promptInfo.appName,
        reason: promptInfo.reason,
        impact: promptInfo.impact,
        requiresSystemPrompt: promptInfo.requiresSystemPrompt,
        rememberForMinutes: promptInfo.rememberForMinutes,
        commandHash: promptInfo.commandHash,
        approvalTtlSeconds: promptInfo.approvalTtlSeconds,
        remember: promptInfo.remember,
      };
    }
  }

  // ============================================================
  // RESULT
  // ============================================================
  if (wasModified) {
    return { type: 'modify', input: currentInput };
  }
  return { type: 'allow' };
}

// ============================================================
// ASK-MODE PROMPT DECISION (centralized across backends)
// ============================================================

interface PromptInfo {
  promptType: 'bash' | 'file_write' | 'mcp_mutation' | 'api_mutation' | 'admin_approval';
  description: string;
  command?: string;
  appName?: string;
  reason?: string;
  impact?: string;
  requiresSystemPrompt?: boolean;
  rememberForMinutes?: number;
  commandHash?: string;
  approvalTtlSeconds?: number;
  /** What an "Always Allow" answer stores: the same key the whitelist check below looks up. */
  remember?: PermissionRemember;
}

function hashCommand(command: string): string {
  return createHash('sha256').update(command, 'utf8').digest('hex');
}

function toDisplayName(token: string): string {
  return token.replace(/[-_]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

function classifyAdminApproval(command: string): PromptInfo | null {
  const trimmed = command.trim();
  const normalized = trimmed.toLowerCase();

  const brewInstallCask = normalized.match(/^brew\s+install\s+--cask\s+([^\s]+).*$/);
  if (brewInstallCask) {
    const appToken = brewInstallCask[1] ?? 'application';
    return {
      promptType: 'admin_approval',
      description: `Admin approval required for cask install: ${appToken}`,
      command: trimmed,
      appName: toDisplayName(appToken),
      reason: 'Homebrew needs admin access to complete post-install steps.',
      impact: 'May install files in /Applications and system-managed directories.',
      requiresSystemPrompt: process.platform === 'darwin',
      rememberForMinutes: 10,
      commandHash: hashCommand(trimmed),
      approvalTtlSeconds: 120,
    };
  }

  const brewUpgradeCask = normalized.match(/^brew\s+upgrade\s+--cask\s+([^\s]+).*$/);
  if (brewUpgradeCask) {
    const appToken = brewUpgradeCask[1] ?? 'application';
    return {
      promptType: 'admin_approval',
      description: `Admin approval required for cask upgrade: ${appToken}`,
      command: trimmed,
      appName: toDisplayName(appToken),
      reason: 'Homebrew needs admin access to replace app files in protected locations.',
      impact: 'May replace app binaries in /Applications and system-managed directories.',
      requiresSystemPrompt: process.platform === 'darwin',
      rememberForMinutes: 10,
      commandHash: hashCommand(trimmed),
      approvalTtlSeconds: 120,
    };
  }

  if (/^installer\s+-pkg\s+.+\s+-target\s+\//.test(normalized)) {
    return {
      promptType: 'admin_approval',
      description: 'Admin approval required for macOS installer package',
      command: trimmed,
      appName: 'Installer Package',
      reason: 'The installer writes files to protected system locations.',
      impact: 'May install system services, app files, or startup items.',
      requiresSystemPrompt: process.platform === 'darwin',
      rememberForMinutes: 5,
      commandHash: hashCommand(trimmed),
      approvalTtlSeconds: 120,
    };
  }

  return null;
}

function wrapCommandForMacAdminPrompt(command: string): string {
  // Escape for AppleScript shell string: \ -> \\, " -> \", $ -> \$
  const escaped = command
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\$/g, '\\$');

  return `osascript -e 'do shell script "${escaped}" with administrator privileges'`;
}

/**
 * Determine if user approval is needed in 'ask' mode.
 *
 * Returns prompt info if user should be asked, null if auto-allowed.
 * This is the single source of truth for ask-mode decisions across all agents.
 * `shouldAllowToolInMode()` always returns `{allowed: true}` in ask mode, so
 * the prompt decision lives here rather than being inferred from a permission
 * check.
 */
export function shouldPromptInAskMode(
  toolName: string,
  input: Record<string, unknown>,
  permissionManager: PermissionManagerLike,
  permissionsContext: PermissionsContext,
  plansFolderPath?: string,
  onDebug?: (message: string) => void,
): PromptInfo | null {

  // --- File writes ---
  if (FILE_WRITE_TOOLS.has(toolName)) {
    const filePath = (input.file_path as string) || (input.notebook_path as string) || 'unknown';
    // "Always Allow" covers writes into the same folder, never other paths (~/.ssh, ~/.zshrc).
    const rememberKey = filePath !== 'unknown' ? getFileWriteRememberKey(filePath) : null;
    if (rememberKey && permissionManager.isCommandWhitelisted(rememberKey)) {
      onDebug?.(`Auto-allowing "${toolName}" to "${filePath}" (folder previously approved)`);
      return null;
    }
    // Honor the workspace allowedWritePaths allowlist here too. Explore mode already
    // auto-allows these paths, so re-prompting for them in Ask mode only pushed
    // automations to Allow-All (OSS #1065). Writes outside the allowlist still prompt.
    if (filePath !== 'unknown') {
      const { allowedWritePaths } = permissionsConfigCache.getMergedConfig(permissionsContext);
      if (allowedWritePaths.length > 0 && matchesAllowedWritePath(filePath, allowedWritePaths)) {
        onDebug?.(`Auto-allowing "${toolName}" to "${filePath}" via allowedWritePaths`);
        return null;
      }
    }
    return {
      promptType: 'file_write',
      description: `${toolName}: ${filePath}`,
      command: filePath,
      remember: rememberKey ? { kind: 'command', key: rememberKey } : undefined,
    };
  }

  // --- Monitor: runs its `command` in a shell as Bash does (a WebSocket watch only reads) ---
  if (toolName === 'Monitor') {
    if (input.command === undefined) return null;
    return shouldPromptInAskMode('Bash', { command: input.command }, permissionManager, permissionsContext, plansFolderPath, onDebug);
  }

  // --- Bash commands ---
  if (toolName === 'Bash') {
    const command = typeof input.command === 'string' ? input.command : '';
    const baseCommand = permissionManager.getBaseCommand(command);

    const adminPrompt = classifyAdminApproval(command);
    if (adminPrompt) {
      return adminPrompt;
    }

    // Auto-allow read-only commands using full AST-based validation
    // (same pipeline as Explore mode — catches redirects, substitutions, pipes to write commands)
    const mergedConfig = permissionsConfigCache.getMergedConfig(permissionsContext);
    if (isReadOnlyBashCommandWithConfig(command, mergedConfig)) {
      onDebug?.(`Auto-allowing read-only command: ${baseCommand}`);
      return null;
    }

    // Session whitelist. The key covers exactly this one plain command; chains,
    // wrappers and dangerous commands have no key (permission-remember.ts).
    const rememberKey = getBashRememberKey(command);
    if (rememberKey && permissionManager.isCommandWhitelisted(rememberKey)) {
      onDebug?.(`Auto-allowing "${rememberKey}" (previously approved)`);
      return null;
    }

    // Domain whitelist for a single plain curl/wget call: every host it contacts must be approved, for what it does there.
    const hosts = getNetworkCommandDomains(command);
    if (hosts && hosts.length > 0 && hosts.every(host => permissionManager.isDomainWhitelisted(host))) {
      onDebug?.(`Auto-allowing ${baseCommand} to ${hosts.join(', ')} (domains whitelisted)`);
      return null;
    }

    const remember: PermissionRemember | undefined = hosts && hosts.length > 0
      ? { kind: 'domains', domains: hosts }
      : rememberKey ? { kind: 'command', key: rememberKey } : undefined;
    return {
      promptType: 'bash',
      description: `Execute: ${command}`,
      command,
      remember,
    };
  }

  // --- export_artifact (ART-36): a copy of an artifact leaves for a folder or the project's Library ---
  // A folder export writes files there, so it asks like a file write (the folder's "Always Allow",
  // allowedWritePaths); a Library copy asks once per session.
  if (/(?:^|__)export_artifact$/.test(toolName)) {
    const format = typeof input.format === 'string' ? input.format : 'a file';
    if (input.destination === 'folder') {
      const folder = typeof input.path === 'string' && input.path.trim() ? input.path.trim() : 'unknown';
      const target = folder === 'unknown' ? folder : `${folder.replace(/[\\/]+$/, '')}/export`;
      const rememberKey = folder !== 'unknown' ? getFileWriteRememberKey(target) : null;
      if (rememberKey && permissionManager.isCommandWhitelisted(rememberKey)) {
        onDebug?.(`Auto-allowing "${toolName}" into "${folder}" (folder previously approved)`);
        return null;
      }
      if (folder !== 'unknown') {
        const { allowedWritePaths } = permissionsConfigCache.getMergedConfig(permissionsContext);
        if (allowedWritePaths.length > 0 && matchesAllowedWritePath(target, allowedWritePaths)) {
          onDebug?.(`Auto-allowing "${toolName}" into "${folder}" via allowedWritePaths`);
          return null;
        }
      }
      return {
        promptType: 'file_write',
        description: `Export artifact ${String(input.id ?? '')} as ${format} into ${folder}`,
        command: folder,
        remember: rememberKey ? { kind: 'command', key: rememberKey } : undefined,
      };
    }
    if (permissionManager.isCommandWhitelisted(toolName)) return null;
    return {
      promptType: 'mcp_mutation',
      description: `Export artifact ${String(input.id ?? '')} as ${format} to the project's Library`,
      command: toolName,
      remember: { kind: 'command', key: toolName },
    };
  }

  // --- phone_tool (MCH-8): it runs the project's own app, on a phone of the workspace that holds nothing of a person ---
  if (isPhoneToolName(toolName)) {
    if (permissionManager.isCommandWhitelisted(toolName)) return null;
    const command = Array.isArray(input.command) ? input.command.join(' ') : String(input.command ?? '');
    return {
      promptType: 'mcp_mutation',
      description: `Use the phone of this workspace: ${command}`,
      command: toolName,
      remember: { kind: 'command', key: toolName },
    };
  }

  // --- Computer use: its own per-app prompt (allow / always / deny) is the approval ---
  if (isComputerUseToolName(toolName)) {
    return null;
  }

  // --- Web fetches and searches (Claude Code asks before both in Manual) ---
  if (toolName === 'WebFetch') {
    const url = typeof input.url === 'string' ? input.url : '';
    let host = '';
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      host = '';
    }
    if (host && permissionManager.isDomainWhitelisted(host)) return null;
    return {
      promptType: 'mcp_mutation',
      description: `Fetch ${url || 'a web page'}`,
      command: url,
      remember: host ? { kind: 'domains', domains: [host] } : undefined,
    };
  }
  if (toolName === 'WebSearch') {
    if (permissionManager.isCommandWhitelisted('WebSearch')) return null;
    const query = typeof input.query === 'string' ? input.query : '';
    return { promptType: 'mcp_mutation', description: `Web search: ${query}`, command: query, remember: { kind: 'command', key: 'WebSearch' } };
  }

  // --- API mutations (`mcp__stripe__api_stripe`): judged by the method and the path, as the person sees them on the card ---
  const api = apiCallOf(toolName, input);
  if (api) {
    // Freestanding policy: GET / allowlisted endpoints (shared with the Pages action bridge)
    const policy = evaluateApiEndpointPolicy(api.method, api.path, permissionsContext, api.source);
    if (policy.decision === 'allow') {
      if (policy.reason === 'endpoint-allowlisted') {
        onDebug?.(`Auto-allowing API "${api.method} ${api.path}" (whitelisted in permissions.json)`);
      }
      return null;
    }
    // A yes is about this method, this path and this source
    const key = `api:${api.source} ${policy.description}`;
    if (permissionManager.isCommandWhitelisted(key)) {
      onDebug?.(`Auto-allowing API "${policy.description}" of ${api.source} (previously approved)`);
      return null;
    }
    return {
      promptType: 'api_mutation',
      description: `API: ${api.source} ${policy.description}`,
      command: policy.description,
      remember: { kind: 'command', key },
    };
  }

  // --- MCP mutations ---
  if (toolName.startsWith('mcp__')) {
    // Freestanding policy: blocked-in-safe-mode = mutation (shared with the Pages action bridge)
    // Same read-only rules as Explore mode (default verbs + workspace/source patterns): a tool
    // Explore runs silently must not prompt in Ask.
    const policy = evaluateMcpToolPolicy(toolName, input, { plansFolderPath, permissionsContext });
    if (policy.decision === 'allow') {
      // Read-only MCP tool — no prompt needed
      return null;
    }
    // It's a mutation — check session whitelist
    if (permissionManager.isCommandWhitelisted(toolName)) {
      onDebug?.(`Auto-allowing "${toolName}" (previously approved)`);
      return null;
    }
    return {
      promptType: 'mcp_mutation',
      description: policy.description,
      command: toolName,
      remember: { kind: 'command', key: toolName },
    };
  }

  return null;
}

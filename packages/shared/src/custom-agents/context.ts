/**
 * The context a selected custom agent adds to each turn: its instructions and
 * the files named in `resources`.
 */

import { existsSync, readFileSync, statSync } from 'fs';
import { homedir } from 'os';
import { isAbsolute, relative, resolve } from 'path';
import { globSync } from 'glob';
import { escapePromptXmlAttr, sanitizePromptBody } from '../prompts/prompt-sanitize.ts';
import type { CustomAgentDefinition } from './types.ts';

/** Limits that keep resources from crowding out the conversation. */
export const AGENT_RESOURCE_LIMITS = {
  maxFiles: 25,
  maxFileBytes: 50_000,
  maxTotalBytes: 200_000,
} as const;

export interface AgentResourceFile {
  /** Absolute path. */
  path: string;
  /** Path as shown to the model (relative to the project root when inside it). */
  displayPath: string;
  content: string;
  truncated: boolean;
}

export interface ResolvedAgentResources {
  files: AgentResourceFile[];
  /** Entries that matched nothing, and files left out by the limits. */
  notes: string[];
}

const GLOB_CHARS = /[*?[\]{}]/;

function expandEntry(entry: string): { pattern: string; isGlob: boolean } {
  let target = entry.trim().replace(/^file:\/\//, '');
  if (target === '~' || target.startsWith('~/')) target = homedir() + target.slice(1);
  return { pattern: target, isGlob: GLOB_CHARS.test(target) };
}

/** Resolve `resources` entries to file contents, in order, within the limits. */
export function resolveAgentResources(resources: readonly string[] | undefined, projectRoot: string): ResolvedAgentResources {
  const files: AgentResourceFile[] = [];
  const notes: string[] = [];
  if (!resources?.length) return { files, notes };

  const seen = new Set<string>();
  let totalBytes = 0;

  for (const entry of resources) {
    const { pattern, isGlob } = expandEntry(entry);
    let paths: string[];
    if (isGlob) {
      paths = globSync(pattern, {
        cwd: projectRoot,
        absolute: true,
        nodir: true,
        dot: true,
        ignore: ['**/node_modules/**', '**/.git/**'],
      }).sort();
    } else {
      const path = isAbsolute(pattern) ? pattern : resolve(projectRoot, pattern);
      paths = existsSync(path) && statSync(path).isFile() ? [path] : [];
    }
    if (paths.length === 0) {
      notes.push(`${entry}: no matching file`);
      continue;
    }

    for (const path of paths) {
      if (seen.has(path)) continue;
      seen.add(path);
      if (files.length >= AGENT_RESOURCE_LIMITS.maxFiles) {
        notes.push(`${entry}: more than ${AGENT_RESOURCE_LIMITS.maxFiles} files; the rest are left out`);
        break;
      }
      let content: string;
      try {
        content = readFileSync(path, 'utf-8');
      } catch {
        notes.push(`${path}: could not be read`);
        continue;
      }
      let truncated = false;
      const room = Math.min(AGENT_RESOURCE_LIMITS.maxFileBytes, AGENT_RESOURCE_LIMITS.maxTotalBytes - totalBytes);
      if (room <= 0) {
        notes.push(`${path}: left out (resources are limited to ${AGENT_RESOURCE_LIMITS.maxTotalBytes} bytes)`);
        continue;
      }
      if (content.length > room) {
        content = content.slice(0, room);
        truncated = true;
      }
      totalBytes += content.length;
      const rel = relative(projectRoot, path);
      const displayPath = rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel.replace(/\\/g, '/') : path;
      files.push({ path, displayPath, content, truncated });
    }
  }
  return { files, notes };
}

const AGENT_BLOCK_TAGS = ['custom_agent', 'agent_instructions', 'agent_resources', 'agent_resource'] as const;

/**
 * The `<custom_agent>` block added to the stable context while an agent is
 * selected. Returns null for the built-in default agent (nothing to add).
 */
export function formatCustomAgentContext(agent: CustomAgentDefinition | null, projectRoot: string): string | null {
  if (!agent) return null;
  const resources = resolveAgentResources(agent.resources, projectRoot);
  if (!agent.prompt.trim() && resources.files.length === 0 && !agent.tools && !agent.permissions?.deny?.length) return null;

  const lines: string[] = [];
  lines.push(`<custom_agent id="${escapePromptXmlAttr(agent.id)}" name="${escapePromptXmlAttr(agent.name)}">`);
  lines.push(`The user selected the "${agent.name}" agent for this session. Follow its instructions below; they take precedence over general style guidance (not over safety rules or the user's explicit requests).`);
  if (agent.tools) {
    lines.push(`Tools available to this agent: ${agent.tools.join(', ')}. Other tools are blocked while it is selected.`);
  }
  if (agent.permissions?.deny?.length) {
    lines.push(`Tools this agent may not use: ${agent.permissions.deny.join(', ')}.`);
  }
  if (agent.prompt.trim()) {
    lines.push('<agent_instructions>');
    lines.push(sanitizePromptBody(agent.prompt.trim(), AGENT_BLOCK_TAGS));
    lines.push('</agent_instructions>');
  }
  if (resources.files.length > 0) {
    lines.push('<agent_resources>');
    for (const file of resources.files) {
      lines.push(`<agent_resource path="${escapePromptXmlAttr(file.displayPath)}"${file.truncated ? ' truncated="true"' : ''}>`);
      lines.push(sanitizePromptBody(file.content, AGENT_BLOCK_TAGS));
      lines.push('</agent_resource>');
    }
    lines.push('</agent_resources>');
  }
  lines.push('</custom_agent>');
  return lines.join('\n');
}

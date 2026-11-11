/**
 * Slash invocations: what the `/` menu lists and what `/name args` runs.
 *
 * - Plugin commands run as `/{plugin}:{command}`; the command file's body,
 *   with $ARGUMENTS and $1..$9 filled in, becomes the prompt.
 * - Skills run as `/{slug}` (any skill, plugin or not), and also as
 *   `/{plugin}:{slug}` for a plugin skill (Claude Code spelling); they become
 *   a `[skill:{slug}]` mention. A subfolder's skill (SKL-06) runs by its full
 *   name, `/{scope}:{name}`.
 */

import type { LoadedSkill } from '../skills/types.ts';
import { readPluginMarkdownFile } from './manifest.ts';
import { getPluginSourceSlugs } from './activation.ts';
import type { LoadedPlugin, SlashInvocation, SlashInvocationResolution } from './types.ts';
import { isReservedSlashCommandName } from '../slash-commands/editor-commands.ts';
import type { CommandFileInfo } from '../slash-commands/commands.ts';

/** `/name` or `/plugin:name`, then optional arguments */
const SLASH_PATTERN = /^\/([a-z0-9][\w-]*)(?::([\w-]+))?(?:\s+([\s\S]*))?$/i;

/**
 * Everything the `/` menu can run: command files (MSH-10, used or not), enabled plugin commands,
 * then skills. A skill named like a used command file is left out: the command file wins.
 */
export function listSlashInvocations(plugins: LoadedPlugin[], skills: LoadedSkill[], commandFiles: readonly CommandFileInfo[] = []): SlashInvocation[] {
  const items: SlashInvocation[] = [];
  const fileNames = new Set<string>();
  for (const file of commandFiles) {
    // A CommandFile carries its body too: never send it to the menu
    const { name, path, description, argumentHint, body: _body, ...commandFile } = file as CommandFileInfo & { body?: string };
    if (!file.unused) fileNames.add(name.toLowerCase());
    items.push({
      kind: 'file',
      name,
      label: name,
      ...(description ? { description } : {}),
      ...(argumentHint ? { argumentHint } : {}),
      path,
      commandFile,
    });
  }
  for (const plugin of plugins) {
    if (!plugin.enabled) continue;
    for (const command of plugin.commands) {
      if (!command.enabled) continue;
      items.push({
        kind: 'command',
        name: `${plugin.name}:${command.name}`,
        label: `${plugin.name}:${command.name}`,
        description: command.description,
        argumentHint: command.argumentHint,
        pluginName: plugin.name,
        path: command.path,
      });
    }
  }
  for (const skill of skills) {
    // A skill named like a built-in or editor command (`/btw`, `/compact`…) never replaces it
    if (isReservedSlashCommandName(skill.slug) || fileNames.has(skill.slug.toLowerCase())) continue;
    items.push({
      kind: 'skill',
      name: skill.slug,
      label: skill.metadata.name,
      description: skill.metadata.description,
      pluginName: skill.pluginName,
      skillSlug: skill.slug,
      ...(skill.metadata.modeSlugs ? { modeSlugs: skill.metadata.modeSlugs } : {}),
      ...(skill.nested ? { folder: skill.nested.folder } : {}),
      path: `${skill.path}/SKILL.md`,
    });
  }
  return items;
}

/** Split arguments on whitespace, keeping "quoted parts" together */
export function splitArguments(args: string): string[] {
  const parts: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(args)) !== null) parts.push(m[1] ?? m[2] ?? m[3] ?? '');
  return parts;
}

/**
 * Fill a command body with its arguments ($ARGUMENTS, $1..$9). When the body
 * uses neither, non-empty arguments are appended, as Claude Code does.
 */
export function expandCommandArguments(body: string, args: string): string {
  const trimmed = args.trim();
  const positional = splitArguments(trimmed);
  const usesArgs = /\$ARGUMENTS\b|\$[1-9]\b/.test(body);
  let out = body
    .replace(/\$ARGUMENTS\b/g, trimmed)
    .replace(/\$([1-9])\b/g, (_, n: string) => positional[Number(n) - 1] ?? '');
  if (!usesArgs && trimmed) out = `${out}\n\nARGUMENTS: ${trimmed}`;
  return out;
}

/**
 * Resolve `/name args` against installed plugins and skills.
 * Returns null when the text is not a known command or skill.
 */
export function resolveSlashInvocation(
  text: string,
  plugins: LoadedPlugin[],
  skills: LoadedSkill[],
): SlashInvocationResolution | null {
  const match = text.trim().match(SLASH_PATTERN);
  if (!match) return null;
  const first = match[1]!;
  const second = match[2];
  const args = (match[3] ?? '').trim();

  if (second) {
    const plugin = plugins.find(p => p.name === first && p.enabled);
    // A subfolder's skill (SKL-06) by its full name: /apps-web:release-notes
    const nested = skills.find(s => s.nested && s.slug === `${first}:${second}`);
    if (!plugin) return nested ? skillResolution(nested, args) : null;
    const command = plugin.commands.find(c => c.name === second && c.enabled);
    if (command) {
      const parsed = readPluginMarkdownFile(command.path);
      if (!parsed) return null;
      return {
        kind: 'command',
        pluginName: plugin.name,
        commandName: command.name,
        arguments: args,
        prompt: expandCommandArguments(parsed.body, args),
        sourceSlugs: getPluginSourceSlugs(plugin),
        model: command.model,
        allowedTools: command.allowedTools,
      };
    }
    // Claude Code spelling for a plugin skill: /plugin:skill
    const skill = skills.find(s => s.slug === second && s.pluginName === plugin.name);
    if (skill) {
      return { kind: 'skill', skillSlug: skill.slug, pluginName: plugin.name, arguments: args, prompt: `[skill:${skill.slug}]${args ? ` ${args}` : ''}` };
    }
    return nested ? skillResolution(nested, args) : null;
  }

  if (isReservedSlashCommandName(first)) return null;
  const skill = skills.find(s => s.slug === first);
  if (!skill) return null;
  return { kind: 'skill', skillSlug: skill.slug, pluginName: skill.pluginName, arguments: args, prompt: `[skill:${skill.slug}]${args ? ` ${args}` : ''}` };
}

function skillResolution(skill: LoadedSkill, args: string): SlashInvocationResolution {
  return { kind: 'skill', skillSlug: skill.slug, pluginName: skill.pluginName, arguments: args, prompt: `[skill:${skill.slug}]${args ? ` ${args}` : ''}` };
}

/**
 * What a plugin may do, read from its files and not from what it says about itself (CTL-14): what runs by itself, what it starts, which addresses stand in it.
 * An administrator sees it before the plugin is allowed, and of a new version what is different. What a program in it does when it runs nobody can read from
 * here, so each file that runs is named.
 */
import { existsSync, readFileSync } from '../utils/guarded-fs.ts';
import { join } from 'path';
import type { PluginBrings } from '@nexgile/platform-client';
import { collectShellCommands, commandBaseName, unwrapCommand } from '../agent/core/shell-commands.ts';
import type { LoadedHooksJsonHook } from '../hooks/hooks-file.ts';
import type { PluginFile } from './bundle.ts';
import { loadPluginFolderHooks } from './hooks.ts';
import { loadPluginFromDir } from './loader.ts';
import { listPluginSourceFolders, readPluginManifest, readPluginMcpServers } from './manifest.ts';
import { PLUGIN_MANIFEST_FILES } from './paths.ts';

const MOST = 200;
/** Words of a shell, and what every machine has. */
const NO_PROGRAMS = new Set(['', '.', ':', '[', '[[', 'alias', 'break', 'case', 'cat', 'cd', 'chmod', 'continue', 'cp', 'cut', 'date', 'dirname', 'basename', 'do', 'done', 'echo', 'elif', 'else', 'esac', 'eval', 'exit', 'export', 'false', 'fi', 'for', 'function', 'grep', 'head', 'if', 'in', 'local', 'ls', 'mkdir', 'mktemp', 'mv', 'printf', 'pwd', 'read', 'return', 'rm', 'sed', 'set', 'shift', 'sh', 'sleep', 'sort', 'source', 'tail', 'tee', 'test', 'then', 'touch', 'tr', 'trap', 'true', 'type', 'unset', 'until', 'wait', 'wc', 'while', 'xargs', '{', '}', '(', ')']);
/** Texts for people: an address in them is no address that the plugin asks. What an agent reads counts. */
const FOR_PEOPLE = /(?:^|\/)(?:readme|changelog|changes|history|license|licence|notice|contributing|security|code_of_conduct|authors)(?:\.[a-z]+)?$|^(?:docs?|examples?|tests?|__tests__)\//i;
/** Addresses that name a format and are never asked. */
const NAMES_ONLY = new Set(['json.schemastore.org', 'json-schema.org', 'schema.org', 'www.w3.org', 'www.apache.org', 'opensource.org', 'example.com', 'www.example.com']);
const ADDRESS = /\b(?:https?|wss?):\/\/(?:[^\s/@"'`<>]+@)?(\[[0-9a-f:]+\]|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(:\d{1,5})?(?![a-z0-9.-]*[{$])/gi;

const textDecoder = new TextDecoder('utf-8', { fatal: true });
const textOf = (bytes: Uint8Array): string | null => {
  if (bytes.includes(0)) return null;
  try {
    return textDecoder.decode(bytes);
  } catch {
    return null;
  }
};
const SHEBANG = /^#!\s*(\S+)(?:[ \t]+(?:-S[ \t]+)?(\S+))?/;
const isPicture = (path: string) => /\.(?:png|jpe?g|gif|webp|ico|svg|woff2?|ttf|otf|mp4|webm|pdf)$/i.test(path);

/** Programs that a line starts. A file of the plugin itself is named by what runs it. */
function programsOf(line: string, root: string): string[] {
  return collectShellCommands(line).flatMap(({ argv }) => {
    const { argv: plain } = unwrapCommand(argv);
    const [word = ''] = plain;
    if (/PLUGIN_ROOT/.test(word) || word.startsWith(root)) {
      const path = word.replace(/^.*PLUGIN_ROOT\}?[\\/]?/, '').replace(`${root}/`, '');
      const [, program, second] = (existsSync(join(root, path)) ? SHEBANG.exec(readFileSync(join(root, path)).subarray(0, 200).toString('utf-8')) : null) ?? [];
      return program ? [commandBaseName(program) === 'env' ? second ?? '' : commandBaseName(program)] : [];
    }
    return /^[A-Za-z_]\w*=/.test(word) || /[$`*?]/.test(word) ? [] : [commandBaseName(word)];
  }).filter((name) => !NO_PROGRAMS.has(name) && /^[\w.+-]+$/.test(name));
}

const whenOf = ({ hook: { matcher } }: LoadedHooksJsonHook): string | null => {
  const words = [matcher.tools, matcher.subjects, matcher.paths, matcher.modes].flatMap((one) => one ?? []);
  return words.length > 0 ? words.join(', ').slice(0, 300) : null;
};
/** The command as it is written in the file: the hooks of a plugin are commands and nothing else (hooks/claude-format.ts). */
const runsOf = ({ hook: { command = '', args }, origin }: LoadedHooksJsonHook): string => (origin.shellForm ? args.at(-1) ?? '' : [command, ...args].join(' ')).slice(0, 1_000);
const quoted = (words: readonly string[]): string => words.map((word) => JSON.stringify(word)).join(' ');

/** `root`: its files in a folder, `files`: the same. */
export function whatPluginBrings(root: string, files: readonly PluginFile[]): PluginBrings {
  const { manifest } = readPluginManifest(root);
  const plugin = loadPluginFromDir(root);
  const { hooks } = loadPluginFolderHooks('', plugin.name, root);
  const inPlugin = (text: string) => text.split(root).join('${CLAUDE_PLUGIN_ROOT}');
  let more = 0;
  const some = <T>(all: readonly T[]): T[] => {
    const different = [...new Map(all.map((one) => [JSON.stringify(one), one])).values()];
    more += Math.max(0, different.length - MOST);
    return different.slice(0, MOST);
  };
  const names = (all: readonly string[]) => some([...all].map((one) => one.slice(0, 200)).sort());

  const sources: PluginBrings['sources'] = [];
  const programs: string[] = [];
  const addresses = new Set<string>();
  const addressesIn = (text: string) => {
    for (const [, host = '', port = ''] of text.matchAll(ADDRESS)) if (!NAMES_ONLY.has(host.toLowerCase())) addresses.add(`${host}${port}`.toLowerCase().slice(0, 253));
  };
  for (const [name, server] of Object.entries(readPluginMcpServers(root, manifest).servers)) {
    if (server.command) programs.push(...programsOf(quoted([server.command, ...(server.args ?? [])]), root));
    sources.push({ name: name.slice(0, 200), kind: server.command ? 'program' : 'address', reaches: inPlugin(server.command ? [server.command, ...(server.args ?? [])].join(' ') : server.url ?? '').slice(0, 1_000) });
  }
  for (const folder of listPluginSourceFolders(root)) {
    try {
      const config = JSON.parse(readFileSync(join(root, 'sources', folder, 'config.json'), 'utf-8')) as { name?: string; type?: string; mcp?: { command?: string; args?: string[]; url?: string }; api?: { baseUrl?: string }; local?: { path?: string } };
      const { mcp, api, local } = config;
      if (mcp?.command) programs.push(...programsOf(quoted([mcp.command, ...(mcp.args ?? [])]), root));
      sources.push({
        name: String(config.name ?? folder).slice(0, 200),
        kind: mcp?.command ? 'program' : config.type === 'local' ? 'folder' : 'address',
        reaches: inPlugin(mcp?.command ? [mcp.command, ...(mcp.args ?? [])].join(' ') : mcp?.url ?? api?.baseUrl ?? local?.path ?? '').slice(0, 1_000),
      });
    } catch {
      // No source that loads
    }
  }
  for (const { hook, origin } of hooks) programs.push(...programsOf(origin.shellForm ? hook.args.at(-1) ?? '' : quoted([hook.command ?? '', ...hook.args]), root));

  const scripts: string[] = [];
  const binaries: string[] = [];
  for (const { path, bytes, executable } of files) {
    const text = textOf(bytes);
    if (text === null) {
      if (!isPicture(path)) binaries.push(path.slice(0, 500));
      continue;
    }
    if (executable || text.startsWith('#!')) scripts.push(path.slice(0, 500));
    if (!FOR_PEOPLE.test(path)) addressesIn(text);
  }

  const out = {
    hooks: some(hooks.map((one) => ({ event: (one.origin.claudeEvent ?? one.hook.event).slice(0, 60), when: whenOf(one), runs: inPlugin(runsOf(one)) }))),
    commands: names(plugin.commands.map(({ name }) => name)),
    agents: names(plugin.agents.map(({ name }) => name)),
    skills: names(plugin.skills.map(({ slug }) => slug)),
    sources: some(sources),
    addresses: names([...addresses]),
    programs: names(programs),
    scripts: some(scripts.sort()),
    binaries: some(binaries.sort()),
    instructs: Boolean(plugin.instructions) || plugin.activation.mode === 'always',
  };
  return { ...out, more };
}

/**
 * The sums of some of its files, by which a plugin is known again under another name (rules.ts asks for half of them): what an agent reads and what runs, the
 * largest first, and nothing that other plugins have too, such as a licence.
 */
export function marksOf(files: readonly PluginFile[], sums: ReadonlyMap<string, string>): string[] {
  const own = files.filter(({ path, bytes }) => bytes.length >= 20 && !FOR_PEOPLE.test(path) && !(PLUGIN_MANIFEST_FILES as readonly string[]).includes(path));
  const sorted = [...own].sort((a, b) => b.bytes.length - a.bytes.length || (a.path < b.path ? -1 : 1));
  return [...new Set(sorted.flatMap(({ path }) => sums.get(path) ?? []))].slice(0, 50);
}

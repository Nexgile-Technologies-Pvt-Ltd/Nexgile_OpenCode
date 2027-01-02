/**
 * **Bring your setup** (CLI-9): the look. It reads the files of the usual tools in a repository and in a home folder and says what each one becomes here, what
 * cannot be taken over and why, and what would have more rights here than there. It writes nothing, runs nothing and sends nothing.
 *
 * Every file in the folders of a tool ends up in the list: taken over, read where it is, or named with a reason. `take.ts` writes what a person ticked, from the
 * plans that this look makes.
 */
import { existsSync, readdirSync, readFileSync, statSync } from '../utils/guarded-fs.ts';
import { basename, dirname, join } from 'node:path';
import type { PermissionRule } from '../agent/mode-types.ts';
import { samePermissionRule } from '../agent/core/permission-rules.ts';
import { DEFAULT_CONFIG_DIR_NAME, resolveConfigDir } from '../config/paths.ts';
import { HOOKS_JSON_MAX_HOOKS } from '../hooks/hooks-file.ts';
import { readHooksJsonEntries } from '../hooks/jsonc-edit.ts';
import { readKeybindingsText, resolveOverrides, stripJsonComments } from '../keybindings/format.ts';
import { parseMcpConfig } from '../mcp-config/parse.ts';
import { NEXGILE_GLOBAL_IGNORE_FILE_NAME, NEXGILE_IGNORE_FILE_NAME } from '../nexgile-project/paths.ts';
import { isReservedAgentId } from '../custom-agents/builtin.ts';
import { isWindowsDeviceName, reservedCommandName } from '../slash-commands/command-names.ts';
import { COMMAND_NAME_PATTERN, countCommandFiles, MAX_COMMAND_FILE_BYTES, MAX_FILES_PER_FOLDER } from '../slash-commands/commands.ts';
import { checkSkillFileContent } from '../skills/problems.ts';
import { IMPORT_TOOLS } from '../slash-commands/editor-commands.ts';
import { ruleToSteering } from '../slash-commands/import-plan.ts';
import { agentText, CannotConvert, convertAgent, convertCommand, convertSkill, readToml, serversOfAgent, type Converted } from './convert-files.ts';
import { convertHooks, whenOf, type ConvertedHook } from './convert-hooks.ts';
import { claudeKeys, codexKeys, convertKeys, geminiKeys, openCodeKeys, type GivenKey } from './convert-keys.ts';
import { ruleOfApproval, ruleOfMode, ruleOfText, ruleOfToolName, rulesOfAddresses, rulesOfOpenCode, rulesOfOurs, rulesOfPermissions, rulesOfPolicies, rulesOfPrefixes, type ConvertedRule } from './convert-rules.ts';
import { convertSource, serversIn } from './convert-sources.ts';
import { Files, fingerprint } from './files.ts';
import { isMemoryOfRepository, isRepositoryFolder, type RepositoryThere, type SentNotes } from './home-files.ts';
import { readFrontMatter } from './front-matter.ts';
import { textField } from './fields.ts';
import { readSetupRecord, type SetupRecord } from './record.ts';
import {
  MEMORY_OF_FOLDERS, MEMORY_SOURCES, OTHER_PLACES, PROJECT_SETTINGS, PROJECT_SOURCES, READ_IN_PLACE, READ_IN_PLACE_AT_HOME, TOOL_DATA, TOOL_FOLDERS, USER_SETTINGS, USER_SOURCES, type SettingsSource, type SourceTable,
} from './sources.ts';
import { SETUP_KINDS, type SetupItem, type SetupKeys, type SetupLook, type SetupNote, type SetupScope, type SetupSecret, type SetupState, type SetupTool } from './types.ts';

/** A path as a person writes it: `.nexgile/commands/ship.md`, `~/.nexgile-opencode/hooks.json` */
export function shownPath(path: string, projectRoot: string | undefined, configDir: string): string {
  const slashes = (text: string): string => text.replace(/\\/g, '/');
  if (projectRoot && slashes(path).startsWith(`${slashes(projectRoot)}/`)) return slashes(path).slice(slashes(projectRoot).length + 1);
  return `${slashes(path)}/`.startsWith(`${slashes(configDir)}/`) ? `~/${DEFAULT_CONFIG_DIR_NAME}${slashes(path).slice(slashes(configDir).length)}` : slashes(path);
}

export interface SetupContext {
  /** The folder of the repository; without it only the home folder is looked at */
  projectRoot?: string;
  /** The home folder whose files are read; without it only the repository is looked at */
  homeDir?: string;
  /** That folder came from another computer (`home-files.ts`) */
  sent?: { repositoryFolder?: string; folder?: string; left?: SentNotes };
  /** The app's folder, where the person's copies go */
  configDir?: string;
  /** The folder with `permissions.json` */
  workspaceRoot: string;
  /** Rules for permission are for one repository here (a cloud workspace), not for every folder of the workspace (the desktop app) */
  isOneRepository?: boolean;
  /** The shortcuts of the desktop app; without them keys of the keyboard are named, and not taken over */
  keys?: SetupKeys;
  /** The system our copies run on */
  platform?: NodeJS.Platform;
}

/** What taking an item over writes */
export type Plan =
  | { kind: 'file'; path: string; text: string }
  | { kind: 'skill'; path: string; text: string; files: Array<{ path: string; from: string }> }
  | { kind: 'source'; path: string; name: string; entry: Record<string, unknown>; secrets: SetupSecret[] }
  | { kind: 'hook'; path: string; id: string; entry: Record<string, unknown>; scripts: Array<{ path: string; from: string }> }
  | { kind: 'rule'; path: string; rule: PermissionRule }
  | { kind: 'ignore'; path: string; line: string }
  /** `instead`: the action that has the key now, and loses it */
  | { kind: 'key'; path: string; command: string; hotkey: string; instead?: string };

export interface PlannedItem { item: SetupItem; plan?: Plan; key: string; wanted: string; target: string }
export interface Looked { look: SetupLook; planned: Map<string, PlannedItem>; record: SetupRecord }

/** Our folders below `~/.nexgile-opencode` and `<repository>/.nexgile` */
const FOLDERS = { instructions: 'steering', memory: 'steering', command: 'commands', agent: 'agents', skill: 'skills' } as const;
const SKILL_FILES = 300;
const SKILL_BYTES = 16 * 1024 * 1024;
const NAMED_FILES = 200;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
export const safeName = (name: string): string => name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\.(?:md|mdc|txt|json|toml)$/i, '').replace(/[^a-z0-9._-]+/g, '-').replace(/^[-._]+|-+$/g, '').slice(0, 64) || 'imported';
/** The folder of a repository in the name of a folder: `/home/ada/shop` is `-home-ada-shop` */

/** A name that people see, when the safe one had to leave letters out: two different names must not become one */
function targetName(name: string): string {
  const safe = safeName(name);
  const plain = name.toLowerCase().replace(/\.(?:md|mdc|txt|json|toml)$/i, '').replace(/\s+/g, '-');
  return safe === plain ? safe : `${safe.slice(0, 55)}-${fingerprint(name).slice(0, 6)}`.replace(/^imported-/, 'setup-');
}

interface Found {
  tool: SetupTool;
  kind: SetupItem['kind'];
  name: string;
  /** Where in the folder it stands */
  path: string;
  part?: string;
  notes?: SetupNote[];
  paths?: string[];
  when?: SetupItem['when'];
  rights?: 'more' | 'fewer';
  text?: string;
  isOff?: boolean;
  secrets?: SetupSecret[];
}

class Look {
  readonly items: PlannedItem[] = [];
  private readonly record: SetupRecord;
  private readonly configDir: string;
  private readonly platform: NodeJS.Platform;
  /** Places that an item of this look has already */
  private readonly names = new Map<string, Set<string>>();
  private readonly claimed = new Map<string, { wanted: string; from: string }>();
  /** Folder → its commands, with the new ones of this look */
  private readonly commandsIn = new Map<string, number>();
  private readonly texts = new Map<string, { raw: Record<string, unknown>; isBroken: boolean }>();
  private readonly ids = new Map<string, number>();

  constructor(private readonly context: SetupContext) {
    this.configDir = context.configDir ?? resolveConfigDir();
    this.platform = context.platform ?? process.platform;
    this.record = readSetupRecord(this.configDir);
  }

  run(): Looked {
    const { projectRoot, homeDir } = this.context;
    if (projectRoot) new Place(this, 'repository', new Files(projectRoot), this.context, this.platform).read();
    if (homeDir) new Place(this, 'person', new Files(homeDir, this.context.sent?.left), this.context, this.platform).read();
    const order = (entry: PlannedItem): number => SETUP_KINDS.indexOf(entry.item.kind) * 2 + (entry.item.scope === 'person' ? 1 : 0);
    const items = this.items.map((entry, index) => ({ entry, index })).sort((a, b) => order(a.entry) - order(b.entry) || a.index - b.index).map(({ entry }) => entry);
    return {
      look: { items: items.map(entry => entry.item), ...(projectRoot ? { repository: basename(projectRoot) } : {}), home: homeDir ? (this.context.sent ? 'sent' : 'here') : 'none', waiting: [], switchedOff: [] },
      planned: new Map(items.map(entry => [entry.item.id, entry])),
      record: this.record,
    };
  }

  /** Our folder for a scope */
  folder(scope: SetupScope): string {
    return scope === 'person' ? this.configDir : join(this.context.projectRoot!, '.nexgile');
  }

  shown(path: string): string { return shownPath(path, this.context.projectRoot, this.configDir); }

  id(scope: SetupScope, found: Found): string {
    const id = `${scope}:${found.tool}:${found.kind}:${found.name}`;
    const count = (this.ids.get(id) ?? 0) + 1;
    this.ids.set(id, count);
    return count === 1 ? id : `${id}#${count}`;
  }

  key(scope: SetupScope, id: string): string {
    return scope === 'person' ? id : `${this.context.projectRoot!}|${id}`;
  }

  /** Named only: read where it is, or not taken over */
  name(scope: SetupScope, found: Found, state: 'here' | 'cannot' | 'same', from: string): void {
    this.push(scope, found, from, { state, isTicked: false, wanted: '', target: '', notes: found.notes ?? [] });
  }

  /** What this app reads where it is has its name already: the same thing of another tool says so, and another thing of that name gets another name */
  claim(plan: Plan, from: string): void {
    if (!this.claimed.has(this.placeOf(plan))) this.claimed.set(this.placeOf(plan), { wanted: this.wanted(plan), from });
  }

  /** Whether one more command would not be listed by this app */
  private isFull(plan: Plan): boolean {
    const folder = dirname(this.placeOf(plan));
    if (!this.commandsIn.has(folder)) this.commandsIn.set(folder, countCommandFiles(folder));
    return this.commandsIn.get(folder)! >= MAX_FILES_PER_FOLDER;
  }

  /** Something with a plan: where it goes, and whether it is there already */
  plan(scope: SetupScope, found: Found, from: string, make: (name: string) => Plan, wish: string): void {
    const id = this.id(scope, found);
    const key = this.key(scope, id);
    const { record } = this;
    const notes = [...(found.notes ?? [])];
    // Killed while it wrote: the file says how far it came. One that was not written yet is new, and finds its name as the first time
    const pending = record.pending[key];
    if (pending && this.current(make(this.nameIn(pending.target))) === pending.wrote) record.items[key] = pending;
    const taken = record.items[key];
    if (!taken && this.isNeverCalled(scope, found.kind, wish)) {
      notes.push({ key: 'nameTaken', params: { name: `/${wish}` } });
      wish = `${wish}-${found.tool}`;
    }
    const probe = make(wish);
    const wanted = this.wanted(probe);
    let plan = probe;
    let state: SetupState;
    if (this.isBroken(probe)) {
      this.push(scope, found, from, { id, state: 'cannot', isTicked: false, wanted, target: '', notes: [{ key: 'targetBroken', params: { path: this.shown(probe.path) } }] });
      return;
    }
    if (taken) {
      plan = make(this.nameIn(taken.target));
      const now = this.current(plan);
      if (now === null) { state = 'new'; notes.unshift({ key: 'removedHere' }); }
      else if (now === wanted) state = 'same';
      else if (taken.wrote === wanted) { state = 'same'; notes.unshift({ key: 'editedHere' }); }
      else if (now === taken.wrote) { state = 'changed'; notes.unshift({ key: 'changedThere' }); }
      else {
        // Changed there and here: ours stays, and theirs can be put beside it
        state = 'exists';
        notes.unshift({ key: 'keepOurs', params: { name: this.nameIn(taken.target) } });
        plan = this.beside(make, wish, found.tool, wanted, plan);
      }
    } else {
      const other = this.claimed.get(this.placeOf(probe));
      const now = this.current(probe);
      if (other && other.wanted === wanted) { state = 'same'; notes.unshift({ key: 'sameAs', params: { from: other.from } }); }
      else if (now === wanted) state = 'same';
      else if (now === null && !other) state = 'new';
      else {
        state = other || this.isTakenByOther(probe, key) ? 'new' : 'exists';
        if (state === 'exists') notes.unshift({ key: 'keepOurs', params: { name: wish } });
        plan = this.beside(make, wish, found.tool, wanted, probe);
        if (this.current(plan) === wanted) state = 'same';
        if (state === 'new' && ['command', 'agent', 'skill', 'source'].includes(found.kind)) notes.push({ key: 'nameTaken', params: { name: found.kind === 'source' ? wish : `/${wish}` } });
      }
    }
    if (found.kind === 'command' && state === 'new') {
      if (this.isFull(plan)) return this.push(scope, found, from, { id, state: 'cannot', isTicked: false, wanted, target: '', notes: [{ key: 'tooManyCommands', params: { limit: String(MAX_FILES_PER_FOLDER) } }] });
      const folder = dirname(this.placeOf(plan));
      this.commandsIn.set(folder, this.commandsIn.get(folder)! + 1);
    }
    if (!this.claimed.has(this.placeOf(plan))) this.claimed.set(this.placeOf(plan), { wanted, from });
    if (found.kind === 'command' || found.kind === 'agent') this.namesIn(FOLDERS[found.kind]).add(this.nameIn(this.placeOf(plan)));
    const isTicked = (state === 'new' && !taken && found.kind !== 'hook' && found.rights !== 'more' && !notes.some(note => note.key === 'wasPrivate' || note.key === 'keyTaken')) || state === 'changed';
    this.push(scope, found, from, { id, state, isTicked, wanted, target: this.placeOf(plan), plan, notes });
  }

  private push(scope: SetupScope, found: Found, from: string, rest: { id?: string; state: SetupState; isTicked: boolean; wanted: string; target: string; plan?: Plan; notes: SetupNote[] }): void {
    const { path: _path, ...shown } = found;
    const id = rest.id ?? this.id(scope, found);
    const now = rest.plan ? this.current(rest.plan) : null;
    this.items.push({
      key: this.key(scope, id),
      wanted: rest.wanted,
      target: rest.target,
      ...(rest.plan ? { plan: rest.plan } : {}),
      item: {
        ...shown, id, scope, from, state: rest.state, isTicked: rest.isTicked, notes: rest.notes,
        ...(rest.plan ? { becomes: this.shown(rest.plan.path) } : {}),
        print: fingerprint(rest.state, rest.wanted, now ?? '-', rest.target).slice(0, 16),
      },
    });
  }

  /** Whether `/name` would answer with something else: the app's own commands come first, an agent answers before a command, and Windows keeps a few names for itself */
  private isNeverCalled(scope: SetupScope, kind: SetupItem['kind'], name: string): boolean {
    if (kind !== 'command' && kind !== 'agent' && kind !== 'skill') return false;
    if (isWindowsDeviceName(name) || reservedCommandName(name, scope === 'person' && kind === 'command' ? 'global' : 'project')) return true;
    return kind === 'command' ? isReservedAgentId(name) || this.namesIn('agents').has(name) : kind === 'agent' && (isReservedAgentId(name) || this.namesIn('commands').has(name));
  }

  /** The commands or agents that are here, in both places, with those of this look */
  private namesIn(folder: 'agents' | 'commands'): Set<string> {
    let here = this.names.get(folder);
    if (!here) {
      const { projectRoot } = this.context;
      const folders = [join(this.configDir, folder), ...(projectRoot ? [join(projectRoot, '.nexgile', folder), ...(folder === 'commands' ? PROJECT_SOURCES.commands.filter(row => row.isHere).map(row => join(projectRoot, ...row.path.split('/'))) : [])] : [])];
      here = new Set(folders.flatMap(path => { try { return readdirSync(path); } catch { return []; } }).map(file => file.replace(/(?:\.prompt)?\.\w+$/, '')));
      this.names.set(folder, here);
    }
    return here;
  }

  /** The same under a free name beside what is there. A rule, a line or a key has one place only: there a tick puts theirs in the place of ours. */
  private beside(make: (name: string) => Plan, wish: string, tool: SetupTool, wanted: string, own: Plan): Plan {
    if (own.kind === 'rule' || own.kind === 'ignore' || own.kind === 'key') return own;
    for (let count = 1; ; count++) {
      const plan = make(`${wish}-${tool}${count === 1 ? '' : `-${count}`}`);
      const now = this.current(plan);
      if ((now === null || now === wanted) && !this.claimed.has(this.placeOf(plan))) return plan;
    }
  }

  /** `<file>` or `<file>#<entry>` */
  placeOf(plan: Plan): string {
    switch (plan.kind) {
      case 'file': case 'skill': return plan.path;
      case 'source': return `${plan.path}#${plan.name}`;
      case 'hook': return `${plan.path}#${plan.id}`;
      case 'rule': return `${plan.path}#${JSON.stringify([plan.rule.capability, plan.rule.source ?? '', plan.rule.match])}`;
      case 'ignore': return `${plan.path}#${plan.line}`;
      case 'key': return `${plan.path}#${plan.command}`;
    }
  }

  private nameIn(target: string): string {
    const hash = target.indexOf('#');
    return hash === -1 ? basename(target).replace(/\.md$/, '') : target.slice(hash + 1);
  }

  private isTakenByOther(plan: Plan, key: string): boolean {
    const place = this.placeOf(plan);
    return Object.entries(this.record.items).some(([other, item]) => other !== key && item.target === place);
  }

  /** The print of what we would write */
  wanted(plan: Plan): string {
    switch (plan.kind) {
      case 'file': return fingerprint(plan.text.trim());
      case 'skill': return fingerprint('SKILL.md', plan.text, ...plan.files.flatMap(file => [file.path, bytesOf(file.from)]));
      case 'source': return entryPrint(plan.entry);
      case 'hook': return entryPrint(plan.entry);
      case 'rule': return fingerprint(plan.rule.effect);
      case 'ignore': return 'line';
      case 'key': return fingerprint(plan.hotkey);
    }
  }

  /** The print of what is at its place now; `null` when nothing is */
  current(plan: Plan): string | null {
    switch (plan.kind) {
      case 'file': { const text = textOf(plan.path); return text === null ? null : fingerprint(text.trim()); }
      case 'skill': return folderPrint(plan.path);
      case 'source': { const servers = this.json(plan.path).raw.mcpServers; const entry = isRecord(servers) ? servers[plan.name] : undefined; return isRecord(entry) ? entryPrint(entry) : entry === undefined ? null : 'other'; }
      case 'hook': { const entry = this.hooks(plan.path).find(hook => hook.id === plan.id); return entry ? entryPrint(entry) : null; }
      case 'rule': { const rule = this.rules(plan.path).find(other => samePermissionRule({ ...other, effect: plan.rule.effect }, plan.rule)); return rule ? fingerprint(rule.effect) : null; }
      case 'ignore': return (textOf(plan.path) ?? '').split(/\r?\n/).some(line => line.trim() === plan.line) ? 'line' : null;
      case 'key': { const key = this.overrides(plan.path)[plan.command]; return key === undefined ? null : fingerprint(key ?? ''); }
    }
  }

  hooks(path: string): Array<Record<string, unknown>> {
    try { return readHooksJsonEntries(textOf(path) ?? ''); } catch { return []; }
  }
  rules(path: string): PermissionRule[] {
    const { rules } = this.json(path).raw;
    return Array.isArray(rules) ? rules.filter((rule): rule is PermissionRule => isRecord(rule)) : [];
  }
  overrides(path: string): Record<string, string | null> { return resolveOverrides(readKeybindingsText(textOf(path) ?? '').entries).overrides; }

  /** A file of ours that is no valid JSON is never written over */
  private isBroken(plan: Plan): boolean {
    if (plan.kind === 'source' || plan.kind === 'rule') return this.json(plan.path).isBroken || (plan.kind === 'source' && !parseMcpConfig(textOf(plan.path) ?? '').valid);
    if (plan.kind === 'key') return readKeybindingsText(textOf(plan.path) ?? '').raw === null;
    if (plan.kind !== 'hook') return false;
    try { readHooksJsonEntries(textOf(plan.path) ?? ''); return false; } catch { return true; }
  }

  private json(path: string): { raw: Record<string, unknown>; isBroken: boolean } {
    let known = this.texts.get(path);
    if (!known) {
      const text = textOf(path);
      try {
        const raw = text?.trim() ? JSON.parse(stripJsonComments(text)) as unknown : {};
        known = isRecord(raw) ? { raw, isBroken: false } : { raw: {}, isBroken: true };
      } catch { known = { raw: {}, isBroken: true }; }
      this.texts.set(path, known);
    }
    return known;
  }

  /** The hooks of one event there, each with the number it has here: the same text keeps its number when another one was put before it */
  hookNames(scope: SetupScope, tool: SetupTool, hooks: ConvertedHook[]): string[] {
    const kept = Object.entries(this.record.items).concat(Object.entries(this.record.pending)).filter(([key]) => key.startsWith(this.key(scope, `${scope}:${tool}:hook:`)));
    const known = new Map(kept.map(([key, item]) => [key.slice(key.lastIndexOf(':') + 1), item.wrote]));
    const names = new Array<string>(hooks.length).fill('');
    const used = new Set<string>();
    const base = (hook: ConvertedHook): string => `${tool}.${hook.event.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`.slice(0, 50);
    const claim = (index: number, name: string): void => { names[index] = name; used.add(name); };
    hooks.forEach((hook, index) => {
      if (!hook.entry) return;
      const print = entryPrint(hook.entry);
      const same = [...known].find(([name, wrote]) => wrote === print && name.startsWith(`${base(hook)}.`) && !used.has(name));
      if (same) claim(index, same[0]);
    });
    hooks.forEach((hook, index) => {
      if (names[index]) return;
      // One that was changed there goes on under its number
      const free = hook.entry ? [...known.keys()].filter(name => name.startsWith(`${base(hook)}.`) && !used.has(name)).sort()[0] : undefined;
      let count = 1;
      while (used.has(`${base(hook)}.${count}`) || known.has(`${base(hook)}.${count}`)) count++;
      claim(index, free ?? `${base(hook)}.${count}`);
    });
    return names;
  }

  get workspaceRoot(): string { return this.context.workspaceRoot; }
  get isHomeSent(): boolean { return this.context.sent !== undefined; }
  get config(): string { return this.configDir; }
}

const textOf = (path: string): string | null => { try { return readFileSync(path, 'utf-8').replace(/^\uFEFF/, ''); } catch { return null; } };
const bytesOf = (path: string): Buffer => { try { return readFileSync(path); } catch { return Buffer.alloc(0); } };

/** An entry without what a person sets here: whether it is on */
export function entryPrint(entry: Record<string, unknown>): string {
  const sorted = (value: unknown): unknown => (Array.isArray(value) ? value.map(sorted) : isRecord(value) ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])])) : value);
  const { disabled: _disabled, enabled: _enabled, id: _id, ...rest } = entry;
  return fingerprint(JSON.stringify(sorted(rest)));
}

function folderPrint(path: string): string | null {
  if (!existsSync(join(path, 'SKILL.md'))) return existsSync(path) && readdirSync(path).length ? 'other' : null;
  const files = new Files(path).walk('.').files.filter(file => file !== 'SKILL.md').sort();
  return fingerprint('SKILL.md', textOf(join(path, 'SKILL.md')) ?? '', ...files.flatMap(file => [file, bytesOf(join(path, ...file.split('/')))]));
}

// ---------------------------------------------------------------------------
// One folder: a repository, or a home folder
// ---------------------------------------------------------------------------

class Place {
  /** Files and folders that are in the list, one way or another */
  private readonly covered = new Set<string>();
  /** The real file behind a link → where it was found first */
  private readonly first = new Map<string, string>();
  private readonly isHome: boolean;
  /** The files are used where they are: they are in the repository, or this is the home folder of this computer */
  private readonly isUsedHere: boolean;

  constructor(private readonly look: Look, private readonly scope: SetupScope, private readonly files: Files, private readonly context: SetupContext, private readonly platform: NodeJS.Platform) {
    this.isHome = scope === 'person';
    this.isUsedHere = !(this.isHome && look.isHomeSent);
  }

  read(): void {
    if (this.isHome && this.look.isHomeSent) this.ours();
    const table: SourceTable = this.isHome ? USER_SOURCES : PROJECT_SOURCES;
    this.claimInPlace();
    for (const path of this.isHome ? [] : READ_IN_PLACE.rules) this.single('codex', path, () => this.look.name(this.scope, { tool: 'codex', kind: 'instructions', name: path, path, notes: [{ key: 'worksHere' }] }, 'here', this.shown(path)));
    for (const tool of IMPORT_TOOLS) {
      this.rules(tool, table);
      this.commands(tool, table);
      this.agents(tool, table);
      this.skills(tool, table.skills.filter(source => source.tool === tool).map(source => source.path), false);
      this.servers(tool, table);
      this.settings(tool, (this.isHome ? USER_SETTINGS : PROJECT_SETTINGS).filter(source => source.tool === tool));
      if (this.isHome) this.memory(tool);
    }
    this.skills('codex', (this.isHome ? READ_IN_PLACE_AT_HOME : READ_IN_PLACE).skills, true);
    this.others();
  }

  private shown(path: string): string { return this.isHome ? `~/${path}` : path; }
  private cover(path: string): void { this.covered.add(path); }
  private cannot(found: Found, note: SetupNote): void { this.look.name(this.scope, { ...found, notes: [note, ...(found.notes ?? [])] }, 'cannot', this.shown(found.path)); }

  /** Once for a file, however many links lead to it */
  private single(tool: SetupTool, path: string, read: () => void, kind: SetupItem['kind'] = 'instructions', name = path): void {
    const is = this.files.kind(path);
    if (!is) return;
    this.cover(path);
    if (is === 'out') return this.cannot({ tool, kind, name, path }, { key: 'leadsOut' });
    const real = this.files.real(path)!;
    const known = this.first.get(real);
    if (known && known !== path) return this.look.name(this.scope, { tool, kind, name, path, notes: [{ key: 'sameAs', params: { from: this.shown(known) } }] }, 'same', this.shown(path));
    this.first.set(real, path);
    read();
  }

  /** The files of a folder of the table, or the file itself. Those with another ending are named: the tool does not read them. */
  private each(tool: SetupTool, kind: SetupItem['kind'], path: string, isDeep: boolean, endings: readonly string[], visit: (file: string, name: string) => void): void {
    const is = this.files.kind(path);
    if (is === 'out') { this.cover(path); this.cannot({ tool, kind, name: basename(path), path }, { key: 'leadsOut' }); return; }
    if (is !== 'folder') return;
    const { files, out } = this.files.walk(path, isDeep);
    for (const file of out) { this.cover(`${path}/${file}`); this.cannot({ tool, kind, name: file, path: `${path}/${file}` }, { key: 'leadsOut' }); }
    for (const file of files) {
      const ending = endings.find(end => file.toLowerCase().endsWith(end));
      if (ending === undefined) continue;
      const name = file.slice(0, file.length - ending.length);
      this.single(tool, `${path}/${file}`, () => visit(`${path}/${file}`, name), kind, name);
    }
  }

  /** The text of a file, or its note in the list */
  private text(found: Found): string | null {
    const read = this.files.text(found.path);
    if ('text' in read) return read.text;
    this.cannot(found, read.note);
    return null;
  }

  private file(found: Found, target: string, convert: () => Converted | string): void {
    let converted: Converted;
    try {
      const made = convert();
      converted = typeof made === 'string' ? { text: made, notes: [], runs: [] } : made;
    } catch (error) {
      if (error instanceof CannotConvert) return this.cannot(found, error.note);
      return this.cannot(found, { key: 'broken', params: { reason: (error as Error).message.split('\n')[0]!.slice(0, 200) } });
    }
    const folder = join(this.look.folder(this.scope), FOLDERS[found.kind as keyof typeof FOLDERS]);
    this.look.plan(this.scope, {
      ...found,
      notes: [...(found.notes ?? []), ...converted.notes],
      ...(converted.rights ? { rights: converted.rights } : {}),
      ...(converted.runs.length ? { isOff: true, text: converted.runs.join('\n') } : {}),
    }, this.shown(found.path), name => ({ kind: 'file', path: join(folder, `${name}.md`), text: converted.text }), target);
  }

  // -- Instructions -----------------------------------------------------------

  private rules(tool: SetupTool, table: SourceTable): void {
    for (const source of table.rules.filter(row => row.tool === tool)) {
      if (source.unlessExists && this.files.kind(source.unlessExists)) {
        this.single(tool, source.path, () => this.cannot({ tool, kind: 'instructions', name: basename(source.path), path: source.path }, { key: 'notRead' }));
        continue;
      }
      const base: SetupNote[] = [...(source.isOld ? [{ key: 'oldFormat' as const }] : []), ...(source.isPrivate ? [{ key: 'wasPrivate' as const }] : [])];
      const read = (path: string, name: string): void => {
        const found: Found = { tool, kind: 'instructions', name, path, notes: base };
        if (source.isHere) return this.look.name(this.scope, { ...found, notes: [{ key: 'worksHere' }] }, 'here', this.shown(path));
        const text = this.text(found);
        if (text === null) return;
        if (!text.trim()) return this.cannot(found, { key: 'empty' });
        const steering = ruleToSteering(this.withImports(readFrontMatter(text).isLoose ? looseToYaml(text) : text, path), this.shown(path), source.dialect);
        const front = readFrontMatter(steering).data;
        const globs = front.fileMatchPattern;
        const paths = typeof globs === 'string' ? [globs] : Array.isArray(globs) ? globs.map(String) : [];
        const safe = targetName(name);
        this.file({ ...found, ...(paths.length ? { paths } : {}) }, safe.startsWith(tool) ? safe : `${tool}-${safe}`, () => steering);
      };
      if (source.kind === 'file') {
        if (this.files.kind(source.path) !== 'folder') this.single(tool, source.path, () => read(source.path, source.path.replace(/\.(md|mdc|txt)$/i, '').split('/').map(part => part.replace(/^\./, '')).join('-')));
      } else {
        this.each(tool, 'instructions', source.path, source.recursive === true, [source.extension ?? ''], (path, name) => read(path, name.replace(/\.(md|mdc|txt)$/i, '').split('/').join('-')));
      }
      if (source.perMode && !this.isHome) this.perMode(tool, source.path);
    }
  }

  /** `rules-<mode>/` beside a folder of rules: there is nothing like a rule for one mode of another tool */
  private perMode(tool: SetupTool, path: string): void {
    const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '.';
    for (const name of this.files.names(parent)) {
      if (!name.startsWith(`${basename(path)}-`)) continue;
      const full = parent === '.' ? name : `${parent}/${name}`;
      this.cover(full);
      this.cannot({ tool, kind: 'instructions', name, path: full }, { key: 'perMode', params: { mode: name.slice(basename(path).length + 1) } });
    }
  }

  /** `@docs/style.md` in a file of instructions brings that file in. In a repository ours has a way to say so; from a home folder the text itself comes along. */
  private withImports(text: string, from: string, depth = 0): string {
    let isCode = false;
    return text.split('\n').map(line => {
      if (/^\s*(?:```|~~~)/.test(line)) isCode = !isCode;
      if (isCode || !line.includes('@')) return line;
      return line.replace(/(^|\s)@((?:~\/|\.{0,2}\/)?[\w.-]+(?:\/[\w.-]+)*\.(?:md|mdc|txt))\b/g, (whole, before: string, target: string) => {
        const folder = from.includes('/') ? from.slice(0, from.lastIndexOf('/')) : '';
        const path = target.startsWith('~/') ? (this.isHome ? target.slice(2) : null) : normal(`${folder}/${target}`);
        if (!path || this.files.kind(path) !== 'file') return whole;
        if (!this.isHome) return `${before}#[[file:${path}]]`;
        if (depth >= 4) return whole;
        const read = this.files.text(path, 256 * 1024);
        if (!('text' in read)) return whole;
        this.cover(path);
        return `${before}${this.withImports(readFrontMatter(read.text).body.trim(), path, depth + 1)}`;
      });
    }).join('\n');
  }

  // -- Commands, agents, skills -------------------------------------------------

  private commands(tool: SetupTool, table: SourceTable): void {
    for (const source of table.commands.filter(row => row.tool === tool)) {
      this.each(tool, 'command', source.path, source.recursive === true, [source.suffix ?? '.md'], (path, file) => {
        const name = file.split('/').join('.');
        const found: Found = { tool, kind: 'command', name, path, notes: source.isOld ? [{ key: 'oldFormat' }] : [] };
        // One that this app does not use as it is (its name cannot be typed after `/`, or another command has it) is taken over under a name that works
        if (this.commandsHere.has(path)) return this.look.name(this.scope, { ...found, notes: [{ key: 'worksHere' }] }, 'here', this.shown(path));
        const text = this.text(found);
        if (text === null) return;
        if (Buffer.byteLength(text) > MAX_COMMAND_FILE_BYTES) return this.cannot(found, { key: 'tooBig', params: { size: `${Math.ceil(Buffer.byteLength(text) / 1024)} KB`, limit: `${MAX_COMMAND_FILE_BYTES / 1024} KB` } });
        this.file(found, targetName(name), () => convertCommand(tool, text));
      });
    }
  }

  private agents(tool: SetupTool, table: SourceTable): void {
    for (const source of table.agents.filter(row => row.tool === tool)) {
      this.each(tool, 'agent', source.path, source.recursive === true, source.suffix ? [source.suffix] : source.extensions ?? ['.md'], (path, file) => {
        const name = file.split('/').join('-');
        const found: Found = { tool, kind: 'agent', name, path, notes: source.isOld ? [{ key: 'oldFormat' }] : [] };
        const text = this.text(found);
        if (text === null) return;
        this.file(found, targetName(name).replace(/\./g, '-'), () => convertAgent(tool, this.promptInFile(text, path), path));
        for (const [server, value] of serversOfAgent(text, path)) this.server(tool, path, server, value);
      });
    }
  }

  /** `"prompt": "file://./prompts/review.md"` */
  private promptInFile(text: string, path: string): string {
    if (!path.endsWith('.json')) return text;
    return text.replace(/("prompt"\s*:\s*)"file:\/\/([^"]+)"/, (whole, key: string, target: string) => {
      const file = normal(`${path.slice(0, path.lastIndexOf('/'))}/${target}`);
      const read = file ? this.files.text(file) : null;
      if (!read || !('text' in read)) return whole;
      this.cover(file!);
      return `${key}${JSON.stringify(read.text)}`;
    });
  }

  private skills(tool: SetupTool, folders: readonly string[], isHere: boolean): void {
    for (const folder of folders) {
      if (this.files.kind(folder) === 'out') { this.cover(folder); this.cannot({ tool, kind: 'skill', name: basename(folder), path: folder }, { key: 'leadsOut' }); continue; }
      for (const name of this.files.names(folder)) {
        const path = `${folder}/${name}`;
        if (this.files.kind(path) !== 'out' && this.files.kind(`${path}/SKILL.md`) === null) continue;
        this.single(tool, path, () => this.skill(tool, name, path, isHere && this.isUsedHere), 'skill', name);
      }
    }
  }

  private skill(tool: SetupTool, name: string, path: string, isHere: boolean): void {
    const found: Found = { tool, kind: 'skill', name, path, notes: [] };
    if (isHere && this.doesLoad(path)) return this.look.name(this.scope, { ...found, notes: [{ key: 'worksHere' }] }, 'here', this.shown(path));
    const { files, out } = this.files.walk(path);
    if (files.length > SKILL_FILES) return this.cannot(found, { key: 'tooMany', params: { count: String(files.length), limit: String(SKILL_FILES) } });
    const size = files.reduce((sum, file) => sum + this.files.size(`${path}/${file}`), 0);
    if (size > SKILL_BYTES) return this.cannot(found, { key: 'tooBig', params: { size: `${Math.ceil(size / 1024 / 1024)} MB`, limit: `${SKILL_BYTES / 1024 / 1024} MB` } });
    const read = this.files.text(`${path}/SKILL.md`);
    if (!('text' in read)) return this.cannot(found, read.note);
    let converted: Converted;
    try { converted = convertSkill(read.text, name); } catch (error) { return this.cannot(found, error instanceof CannotConvert ? error.note : { key: 'broken', params: { reason: (error as Error).message.slice(0, 200) } }); }
    out.push(...files.filter(file => this.files.isLeft(`${path}/${file}`)));
    const others = files.filter(file => !out.includes(file));
    this.look.plan(this.scope, {
      ...found,
      notes: [...converted.notes, ...out.map((file): SetupNote => ({ key: 'linkLeft', params: { file } }))],
      ...(converted.rights ? { rights: converted.rights } : {}),
      ...(converted.runs.length ? { isOff: true, text: converted.runs.join('\n') } : {}),
    }, this.shown(path), target => this.skillPlan(path, target, converted.text, others), targetName(name));
  }

  private skillPlan(path: string, target: string, text: string, files: readonly string[]): Plan {
    const others = files.filter(file => file !== 'SKILL.md').sort().map(file => ({ path: file, from: this.files.at(`${path}/${file}`) }));
    return { kind: 'skill', path: join(this.look.folder(this.scope), FOLDERS.skill, target), text, files: others };
  }

  /** A skill without a name or a description works in other tools; here both are needed */
  private doesLoad(path: string): boolean {
    const read = this.files.text(`${path}/SKILL.md`);
    return 'text' in read && checkSkillFileContent(read.text) === null;
  }

  /** The other tools' commands of this repository that this app lists as they are (`slash-commands/commands.ts` says which: a name that can be typed, and the first one of that name) */
  private readonly commandsHere = new Set<string>();
  /** Name of a server → the file of this repository that this app takes it from (`mcp-config/project-files.ts`: the first one of that name) */
  private readonly serversHere = new Map<string, string>();

  /** Names of commands, skills and servers that work here as they are, before anything of another tool asks for one */
  private claimInPlace(): void {
    const names = new Set(this.isHome ? [] : this.files.walk('.nexgile/commands').files.filter(file => file.endsWith('.md')).map(file => basename(file, '.md').toLowerCase()));
    for (const source of this.isHome ? [] : PROJECT_SOURCES.commands.filter(row => row.isHere)) {
      const suffix = source.suffix!;
      const deep = (file: string): number => file.split('/').length;
      const files = this.files.kind(source.path) === 'folder' ? this.files.walk(source.path, source.recursive === true).files.filter(file => file.endsWith(suffix)) : [];
      for (const file of files.sort((one, two) => deep(one) - deep(two) || one.localeCompare(two)).slice(0, MAX_FILES_PER_FOLDER)) {
        const path = `${source.path}/${file}`, name = basename(file, suffix);
        if (names.has(name.toLowerCase()) || !COMMAND_NAME_PATTERN.test(name) || reservedCommandName(name, 'project') || this.files.size(path) > MAX_COMMAND_FILE_BYTES) continue;
        const read = this.files.text(path);
        if (!('text' in read)) continue;
        names.add(name.toLowerCase());
        this.commandsHere.add(path);
        try { this.look.claim({ kind: 'file', path: join(this.look.folder(this.scope), FOLDERS.command, `${name}.md`), text: convertCommand(source.tool, read.text).text }, this.shown(path)); } catch { /* an empty one */ }
      }
    }
    const ownFile = join(this.look.folder(this.scope), 'mcp.json');
    for (const { tool, path, format } of this.isHome ? [] : PROJECT_SOURCES.mcp.filter(row => row.isHere)) {
      const read = this.files.kind(path) === 'file' ? this.files.text(path) : null;
      if (!read || !('text' in read)) continue;
      let data: unknown;
      try { data = JSON.parse(stripJsonComments(read.text)); } catch { continue; }
      for (const [name, value] of isRecord(data) ? Object.entries(serversIn(format, data)) : []) {
        const source = convertSource(tool, name, value);
        if (!source.entry || this.serversHere.has(source.name)) continue;
        const plan: Plan = { kind: 'source', path: ownFile, name: source.short!, entry: source.entry, secrets: source.secrets };
        if (this.look.current(plan) !== null) continue;
        this.serversHere.set(source.name, path);
        this.look.claim(plan, this.shown(path));
      }
    }
    for (const folder of this.isUsedHere ? READ_IN_PLACE_AT_HOME.skills : []) {
      if (this.files.kind(folder) !== 'folder') continue;
      for (const name of this.files.names(folder)) {
        const path = `${folder}/${name}`;
        if (this.files.kind(path) !== 'folder' || !this.doesLoad(path)) continue;
        const { files, out } = this.files.walk(path);
        const read = this.files.text(`${path}/SKILL.md`);
        if ('text' in read && files.length <= SKILL_FILES) try { this.look.claim(this.skillPlan(path, name, convertSkill(read.text, name).text, files.filter(file => !out.includes(file))), this.shown(path)); } catch { /* an empty one */ }
      }
    }
  }

  // -- Sources ------------------------------------------------------------------

  private servers(tool: SetupTool, table: SourceTable): void {
    for (const source of table.mcp.filter(row => row.tool === tool)) {
      this.single(tool, source.path, () => {
        const data = this.data({ tool, kind: 'source', name: basename(source.path), path: source.path }, source.path);
        if (!data) return;
        for (const [name, value] of Object.entries(serversIn(source.format, data))) this.server(tool, source.path, name, value, source.isHere === true);
      }, 'source');
      // Its other parts are read with the settings
      this.first.delete(this.files.real(source.path) ?? '');
    }
  }

  private server(tool: SetupTool, path: string, name: string, value: unknown, isHere = false): void {
    const source = convertSource(tool, name, value);
    const found: Found = { tool, kind: 'source', name: source.name || '-', path, part: name, text: source.text, notes: source.notes, ...(source.rights ? { rights: source.rights } : {}) };
    if (isHere && this.serversHere.get(source.name) === path) { const { rights: _rights, ...here } = found; return this.look.name(this.scope, { ...here, notes: [{ key: 'worksHere' }] }, 'here', this.shown(path)); }
    if (!source.entry) return this.look.name(this.scope, found, 'cannot', this.shown(path));
    const file = join(this.look.folder(this.scope), 'mcp.json');
    this.look.plan(this.scope, { ...found, isOff: true, ...(source.secrets.length ? { secrets: source.secrets } : {}) }, this.shown(path), target => ({ kind: 'source', path: file, name: target, entry: source.entry!, secrets: source.secrets }), source.short!);
  }

  // -- Settings files -------------------------------------------------------------

  /** A settings file as an object, or its note in the list */
  private data(found: Found, path: string): Record<string, unknown> | null {
    const text = this.text(found);
    if (text === null) return null;
    try {
      const raw: unknown = path.endsWith('.toml') ? readToml(text) : text.trim() ? JSON.parse(stripJsonComments(text)) : {};
      if (isRecord(raw)) return raw;
      if (Array.isArray(raw)) return { list: raw };
      throw new Error('JSON');
    } catch (error) {
      this.cannot(found, error instanceof CannotConvert ? error.note : { key: 'broken', params: { reason: (error as Error).message.split('\n')[0]!.slice(0, 200) } });
      return null;
    }
  }

  private settings(tool: SetupTool, sources: readonly SettingsSource[]): void {
    for (const source of sources) {
      const read = (path: string): void => {
        const found: Found = { tool, kind: 'other', name: basename(path), path };
        if (source.format === 'codexRules') {
          const text = this.text({ ...found, kind: 'permission' });
          if (text !== null) this.permissions(tool, path, rulesOfPrefixes(text));
          return;
        }
        // A broken file was named when its sources were read
        if (this.look.items.some(entry => entry.item.scope === this.scope && entry.item.from === this.shown(path) && entry.item.state === 'cannot' && ['broken', 'tooBig', 'notText'].includes(entry.item.notes[0]?.key ?? ''))) return;
        const data = this.data(found, path);
        if (data) this.part(tool, path, source.format, data);
      };
      if (source.suffix) this.each(tool, 'other', source.path, true, [source.suffix], read);
      else this.single(tool, source.path, () => read(source.path), 'other', basename(source.path));
    }
  }

  private part(tool: SetupTool, path: string, format: SettingsSource['format'], data: Record<string, unknown>): void {
    const known = new Set(['$schema', 'version', '$docs']);
    const take = (...keys: string[]): void => { for (const key of keys) known.add(key); };
    const left = (extra: readonly string[] = [], prefix = ''): void => {
      for (const key of [...Object.keys(data).filter(name => !known.has(name)), ...extra.map(name => `${prefix}${name}`)]) this.cannot({ tool, kind: 'other', name: key, path, part: key }, settingNote(key));
    };
    switch (format) {
      case 'claude': {
        take('hooks', 'permissions', 'disableAllHooks');
        // This app reads these hooks where they are (`hooks/claude-format.ts`)
        this.hooks(tool, path, data.disableAllHooks === true ? undefined : data.hooks, this.isUsedHere);
        const { rules, left: rest } = rulesOfPermissions(data.permissions);
        this.permissions(tool, path, rules);
        left(rest, 'permissions.');
        return;
      }
      case 'claudeState': {
        // The rest of this file is what the tool keeps for itself: no setting, so it is not named
        const folders = isRecord(data.projects) ? Object.entries(data.projects) : [];
        for (const [folder, value] of folders) {
          const servers = isRecord(value) && isRecord(value.mcpServers) ? Object.entries(value.mcpServers) : [];
          if (!servers.length) continue;
          if (this.isRepository(folder)) for (const [name, server] of servers) this.server(tool, path, name, server);
          else this.cannot({ tool, kind: 'source', name: servers.map(([name]) => name).join(', '), path, part: folder }, { key: 'otherFolder', params: { folder } });
        }
        return;
      }
      case 'claudeKeys': return this.keys(tool, path, claudeKeys(data));
      case 'geminiKeys': return this.keys(tool, path, geminiKeys(data.list));
      case 'opencodeKeys': { take('keybinds'); this.keys(tool, path, openCodeKeys(data)); left(); return; }
      case 'codex': {
        take('mcp_servers', 'hooks', 'approval_policy', 'sandbox_mode', 'developer_instructions', 'instructions', 'tui', 'projects', 'notice');
        this.hooks(tool, path, data.hooks, false);
        this.permissions(tool, path, [...ruleOfMode('approval_policy', data.approval_policy), ...ruleOfMode('sandbox_mode', data.sandbox_mode)]);
        for (const key of ['developer_instructions', 'instructions']) {
          const text = textField(data, key);
          if (text) this.file({ tool, kind: 'instructions', name: key, path, part: key }, `codex-${safeName(key)}`, () => ruleToSteering(text, `${this.shown(path)} (${key})`, 'none'));
        }
        this.keys(tool, path, codexKeys(data.tui));
        left(isRecord(data.tui) ? Object.keys(data.tui).filter(key => key !== 'keymap') : [], 'tui.');
        return;
      }
      case 'codexHooks': { take('hooks', 'description'); this.hooks(tool, path, data.hooks, false); left(); return; }
      case 'cursorHooks': case 'copilotHooks': { take('hooks', 'disableAllHooks'); this.hooks(tool, path, data.disableAllHooks === true ? undefined : data.hooks, false); left(); return; }
      case 'cursorCli': {
        take('permissions', 'approvalMode');
        const { rules, left: rest } = rulesOfPermissions(data.permissions);
        this.permissions(tool, path, [...ruleOfMode('approvalMode', data.approvalMode), ...rules]);
        left(rest, 'permissions.');
        return;
      }
      case 'copilot': {
        take('hooks', 'disableAllHooks', 'allowedUrls', 'deniedUrls', 'defaultPermissionMode', 'permissions');
        this.hooks(tool, path, data.disableAllHooks === true ? undefined : data.hooks, false);
        const { rules, left: rest } = rulesOfPermissions(data.permissions);
        this.permissions(tool, path, [...ruleOfMode('defaultPermissionMode', data.defaultPermissionMode), ...rules, ...rulesOfAddresses(data.allowedUrls, data.deniedUrls)]);
        left(rest, 'permissions.');
        return;
      }
      case 'copilotApprovals': {
        take('locations');
        for (const [folder, value] of isRecord(data.locations) ? Object.entries(data.locations) : []) {
          const approvals = isRecord(value) && Array.isArray(value.tool_approvals) ? value.tool_approvals : [];
          if (this.isRepository(folder)) this.permissions(tool, path, approvals.flatMap(ruleOfApproval));
          else this.cannot({ tool, kind: 'permission', name: folder, path, part: folder }, { key: 'otherFolder', params: { folder } });
        }
        left();
        return;
      }
      case 'gemini': {
        take('mcpServers', 'hooks', 'general', 'tools', 'hooksConfig');
        const isOff = isRecord(data.hooksConfig) && data.hooksConfig.enabled === false;
        this.hooks(tool, path, isOff ? undefined : data.hooks, false);
        const general = isRecord(data.general) ? data.general : {};
        const tools = isRecord(data.tools) ? data.tools : {};
        const names = (value: unknown): string[] => (Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string') : []);
        this.permissions(tool, path, [...ruleOfMode('general.defaultApprovalMode', general.defaultApprovalMode), ...names(tools.exclude).map(name => ruleOfToolName(name, 'deny')), ...names(tools.allowed).map(name => ruleOfToolName(name, 'allow'))]);
        left([...Object.keys(general).filter(key => key !== 'defaultApprovalMode').map(key => `general.${key}`), ...Object.keys(tools).filter(key => key !== 'exclude' && key !== 'allowed').map(key => `tools.${key}`)]);
        return;
      }
      case 'geminiPolicies': { take('rule'); this.permissions(tool, path, rulesOfPolicies(data)); left(); return; }
      case 'opencode': {
        take('mcp', 'permission', 'permissions', 'agent', 'agents', 'mode', 'command', 'commands', 'instructions', 'keybinds');
        this.permissions(tool, path, rulesOfOpenCode(data.permission, data.permissions));
        for (const [name, value] of Object.entries({ ...(isRecord(data.command) ? data.command : {}), ...(isRecord(data.commands) ? data.commands : {}) })) {
          const { template, ...fields } = isRecord(value) ? value : { template: '' };
          this.file({ tool, kind: 'command', name, path, part: `command.${name}` }, targetName(name), () => convertCommand(tool, `---\n${Object.entries(fields).map(([key, field]) => `${key}: ${JSON.stringify(field)}`).join('\n')}\n---\n\n${typeof template === 'string' ? template : ''}`));
        }
        for (const [name, value] of Object.entries({ ...(isRecord(data.mode) ? data.mode : {}), ...(isRecord(data.agent) ? data.agent : {}), ...(isRecord(data.agents) ? data.agents : {}) })) {
          const fields = isRecord(value) ? value : {};
          this.file({ tool, kind: 'agent', name, path, part: `agent.${name}` }, targetName(name).replace(/\./g, '-'), () => {
            const notes: SetupNote[] = [];
            const prompt = textField(fields, 'prompt') ?? textField(fields, 'system') ?? '';
            return { ...agentText(tool, { name, ...fields }, /^\{file:(.+)\}$/.test(prompt) ? this.fileInBraces(prompt, path) : prompt, notes), notes, runs: [] };
          });
        }
        this.namedInstructions(tool, path, data.instructions);
        this.keys(tool, path, openCodeKeys(data));
        left();
      }
    }
  }

  private fileInBraces(text: string, path: string): string {
    const file = normal(`${path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''}/${/^\{file:(.+)\}$/.exec(text)![1]!}`);
    const read = file ? this.files.text(file) : null;
    if (!read || !('text' in read)) return text;
    this.cover(file!);
    return read.text;
  }

  /** `instructions: ["docs/style.md", "https://…"]` */
  private namedInstructions(tool: SetupTool, path: string, value: unknown): void {
    for (const entry of Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : []) {
      const file = /^https?:|[*?[]/.test(entry) ? null : normal(`${path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''}/${entry}`);
      const found: Found = { tool, kind: 'instructions', name: entry, path, part: `instructions: ${entry}` };
      if (!file || this.files.kind(file) !== 'file') { this.cannot(found, { key: 'notRead' }); continue; }
      // Read where they are, or in the list with their own name
      if (this.covered.has(file)) { this.look.name(this.scope, { ...found, notes: [{ key: 'sameAs', params: { from: this.shown(file) } }] }, 'same', this.shown(path)); continue; }
      this.cover(file);
      const read = this.files.text(file);
      if (!('text' in read)) { this.cannot(found, read.note); continue; }
      const isRepository = !this.isHome;
      this.file(found, `${tool}-${targetName(entry.replace(/^\.?\//, '').split('/').join('-'))}`, () => ruleToSteering(isRepository ? `#[[file:${file}]]\n` : read.text, this.shown(file), 'none'));
    }
  }

  private permissions(tool: SetupTool, path: string, rules: readonly ConvertedRule[]): void {
    for (const entry of rules) {
      const found: Found = { tool, kind: 'permission', name: entry.text, path, part: entry.effect, text: entry.text, notes: [...entry.notes], ...(entry.rights ? { rights: entry.rights } : {}) };
      if (entry.isSo) { this.look.name(this.scope, found, 'same', this.shown(path)); continue; }
      if (entry.ignore) {
        const file = this.isHome ? join(this.look.config, NEXGILE_GLOBAL_IGNORE_FILE_NAME) : join(this.context.projectRoot!, NEXGILE_IGNORE_FILE_NAME);
        this.look.plan(this.scope, found, this.shown(path), () => ({ kind: 'ignore', path: file, line: entry.ignore! }), entry.ignore);
        continue;
      }
      if (!entry.rule) { this.look.name(this.scope, found, 'cannot', this.shown(path)); continue; }
      // The rules of the desktop app hold in every folder of the workspace: what one repository allows would be allowed everywhere
      if (!this.isHome && !this.context.isOneRepository) {
        found.notes!.push({ key: 'forEveryFolder' });
        if (entry.effect === 'allow') found.rights = 'more';
      }
      const { rule } = entry;
      this.look.plan(this.scope, found, this.shown(path), () => ({ kind: 'rule', path: join(this.look.workspaceRoot, 'permissions.json'), rule }), entry.text);
    }
  }

  private keys(tool: SetupTool, path: string, given: readonly GivenKey[]): void {
    const { keys } = this.context;
    for (const entry of convertKeys(tool, given, keys?.platform ?? 'linux')) {
      const found: Found = { tool, kind: 'key', name: entry.action, path, part: entry.key, text: entry.key, notes: entry.notes };
      if (!keys) { this.cannot({ ...found, notes: [] }, { key: 'keysInDesktop' }); continue; }
      if (!entry.command || !(entry.command in keys.actions)) { this.look.name(this.scope, { ...found, notes: entry.notes.length ? entry.notes : [{ key: 'keyNoAction', params: { action: entry.action } }] }, 'cannot', this.shown(path)); continue; }
      const { command, hotkey } = entry as { command: string; hotkey: string };
      const now = keys.actions[command] ?? null;
      const other = Object.entries(keys.actions).find(([action, key]) => key === hotkey && action !== command)?.[0];
      const file = join(this.look.config, 'keybindings.json');
      if (now === hotkey) { this.look.name(this.scope, { ...found, notes: [{ key: 'worksHere' }] }, 'same', this.shown(path)); continue; }
      const notes: SetupNote[] = other ? [{ key: 'keyTaken', params: { key: hotkey, action: other } }] : now ? [{ key: 'keyChanged', params: { from: now, to: hotkey, action: command } }] : [];
      this.look.plan(this.scope, { ...found, notes }, this.shown(path), () => ({ kind: 'key', path: file, command, hotkey, ...(other ? { instead: other } : {}) }), command);
    }
  }

  private hooks(tool: SetupTool, path: string, value: unknown, isHere: boolean): void {
    if (value === undefined) return;
    const scripts: Array<{ path: string; from: string }>[] = [];
    let list: Array<{ path: string; from: string }> = [];
    const folder = path.slice(0, path.indexOf('/'));
    const isSent = this.isHome && this.look.isHomeSent;
    const home = isSent ? join(this.look.config, 'setup-files') : this.files.root;
    /** Scripts that a hook names: they are in the list with it, and from another computer they come along */
    const moved = (text: string): string => {
      const there = this.context.sent?.folder?.replace(/[\\/]+$/, '');
      const roots = ['"?\\$HOME"?', '"?\\$\\{HOME\\}"?', '~', '%USERPROFILE%', ...(this.isHome ? [escape(there ?? this.files.root)] : [])];
      let out = text.replace(new RegExp(`(^|[\\s"'=(;|&])(?:${roots.join('|')})[\\\\/]([^\\s"';|&)]+)`, 'g'), (whole, before: string, rest: string) => {
        const file = rest.replace(/\\/g, '/');
        if (!this.isHome || this.files.kind(file) !== 'file') return whole;
        this.cover(file);
        if (!isSent) return whole;
        list.push({ path: join(home, ...file.split('/')), from: this.files.at(file) });
        return `${before}${join(home, ...file.split('/'))}`;
      });
      for (const match of text.matchAll(/(?:^|[\s"'=])(?:"?\$\{?CLAUDE_PROJECT_DIR\}?"?\/|"?\$\(git rev-parse --show-toplevel\)"?\/)?((?:\.{0,2}\/)?[\w.-]+(?:\/[\w.-]+)+)/g)) {
        const file = normal(this.isHome ? `${folder}/${match[1]!}` : match[1]!);
        if (!file || this.files.kind(file) !== 'file') continue;
        this.cover(file);
        if (isSent) list.push({ path: join(home, ...file.split('/')), from: this.files.at(file) });
      }
      return out;
    };
    const converted = convertHooks(value, { tool, scope: this.isHome ? 'global' : 'project', platform: this.platform, folder: join(home, folder), moved: text => moved(text) }).map(hook => { scripts.push([]); return hook; });
    const names = this.look.hookNames(this.scope, tool, converted);
    const file = join(this.look.folder(this.scope), 'hooks.json');
    let room = HOOKS_JSON_MAX_HOOKS - this.look.hooks(file).length - this.look.items.filter(entry => entry.plan?.kind === 'hook' && entry.plan.path === file && entry.item.state === 'new').length;
    converted.forEach((hook, index) => {
      list = [];
      moved(hook.text);
      const found: Found = { tool, kind: 'hook', name: names[index]!, path, part: hook.event, text: hook.text, notes: hook.notes, when: hook.entry ? whenOf(hook.entry) : 'other' };
      if (isHere) return this.look.name(this.scope, { ...found, notes: [{ key: 'worksHere' }] }, 'here', this.shown(path));
      if (!hook.entry) return this.look.name(this.scope, found, 'cannot', this.shown(path));
      if (room <= 0) return this.cannot(found, { key: 'tooManyHooks', params: { limit: String(HOOKS_JSON_MAX_HOOKS) } });
      const own = list;
      this.look.plan(this.scope, { ...found, isOff: true }, this.shown(path), id => ({ kind: 'hook', path: file, id, entry: hook.entry!, scripts: own }), names[index]!);
      if (this.look.items.at(-1)?.item.state === 'new') room--;
    });
  }

  // -- Memory --------------------------------------------------------------------

  private there(projectRoot: string, sent: SetupContext['sent']): RepositoryThere {
    return sent ? { name: basename(projectRoot), ...(sent.repositoryFolder ? { folder: sent.repositoryFolder } : {}) } : { folder: projectRoot };
  }

  /** Whether a folder on the other computer (or this one) is the repository that is looked at */
  private isRepository(folder: string): boolean {
    const { projectRoot, sent } = this.context;
    return projectRoot !== undefined && isRepositoryFolder(folder, this.there(projectRoot, sent));
  }

  private memory(tool: SetupTool): void {
    const { projectRoot, sent } = this.context;
    const isOwn = (name: string): boolean => projectRoot !== undefined && isMemoryOfRepository(name, this.there(projectRoot, sent));
    const read = (path: string, about: string): void => this.each(tool, 'memory', path, true, ['.md'], (file, name) => {
      const found: Found = { tool, kind: 'memory', name: `${about}/${name}`, path: file, notes: [{ key: 'memoryNotes' }] };
      const text = this.text(found);
      if (text === null) return;
      const { data, body } = readFrontMatter(text);
      if (!body.trim()) return this.cannot(found, { key: 'empty' });
      const heading = body.split('\n').map(line => line.replace(/^#+\s*/, '').trim()).find(Boolean) ?? name;
      const description = `${about}: ${textField(data, 'description') ?? heading}`.replace(/\s+/g, ' ').slice(0, 240);
      this.file(found, `${tool}-memory-${targetName(`${about}-${name}`.split('/').join('-'))}`, () => `---\ninclusion: auto\nname: ${JSON.stringify(safeName(`${tool}-memory-${about}-${name}`))}\ndescription: ${JSON.stringify(description)}\nimportedFrom: ${JSON.stringify(this.shown(file))}\n---\n\n${body.trim()}\n`);
    });
    for (const source of MEMORY_SOURCES.filter(row => row.tool === tool)) {
      if (!source.path.includes('{repository}')) { read(source.path, basename(source.path) === 'agent-memory' ? 'agents' : tool); continue; }
      for (const folder of this.files.names(MEMORY_OF_FOLDERS.path)) {
        const path = `${MEMORY_OF_FOLDERS.path}/${folder}/${MEMORY_OF_FOLDERS.memory}`;
        if (this.files.kind(path) !== 'folder' || !this.files.walk(path).files.length) continue;
        if (isOwn(folder)) read(path, basename(projectRoot!));
        else { this.cover(path); this.cannot({ tool, kind: 'memory', name: folder, path }, { key: 'otherFolder', params: { folder } }); }
      }
    }
  }

  // -- This app on another computer ------------------------------------------------

  private ours(): void {
    const top = DEFAULT_CONFIG_DIR_NAME;
    const tool = 'nexgile' as const;
    const copy = (folder: string, kind: 'instructions' | 'agent' | 'command', convert: (text: string, path: string) => Converted | string): void => this.each(tool, kind, `${top}/${folder}`, true, ['.md', ...(kind === 'agent' ? ['.json'] : [])], (path, file) => {
      const found: Found = { tool, kind, name: file, path, notes: [] };
      const text = this.text(found);
      if (text !== null) this.file(found, targetName(file.split('/').join(kind === 'command' ? '.' : '-')), () => convert(text, path));
    });
    copy('steering', 'instructions', text => text);
    copy('commands', 'command', text => convertCommand(tool, text));
    copy('agents', 'agent', (text, path) => convertAgent(tool, text, path));
    this.single(tool, `${top}/AGENTS.md`, () => {
      const found: Found = { tool, kind: 'instructions', name: 'AGENTS.md', path: `${top}/AGENTS.md`, notes: [] };
      const text = this.text(found);
      if (text?.trim()) this.file(found, 'my-agents', () => ruleToSteering(text, this.shown(found.path), 'none'));
      else if (text !== null) this.cannot(found, { key: 'empty' });
    });
    this.skills(tool, [`${top}/skills`], false);
    this.single(tool, `${top}/mcp.json`, () => {
      const data = this.data({ tool, kind: 'source', name: 'mcp.json', path: `${top}/mcp.json` }, 'mcp.json');
      for (const [name, value] of Object.entries(data ? serversIn(undefined, data) : {})) this.server(tool, `${top}/mcp.json`, name, value);
    }, 'source');
    this.single(tool, `${top}/hooks.json`, () => {
      const found: Found = { tool, kind: 'hook', name: 'hooks.json', path: `${top}/hooks.json` };
      const text = this.text(found);
      if (text === null) return;
      let entries: Array<Record<string, unknown>>;
      try { entries = readHooksJsonEntries(text); } catch (error) { return this.cannot(found, { key: 'broken', params: { reason: (error as Error).message.slice(0, 200) } }); }
      const file = join(this.look.folder(this.scope), 'hooks.json');
      for (const entry of entries) {
        const { id, ...rest } = entry;
        const words = [rest.command, ...(Array.isArray(rest.args) ? rest.args : []), rest.prompt, rest.url].filter(word => typeof word === 'string').join(' ');
        this.look.plan(this.scope, { ...found, name: String(id), part: String(rest.event), text: words, when: whenOf(rest), isOff: true, notes: [{ key: 'hookOff' }] }, this.shown(found.path), name => ({ kind: 'hook', path: file, id: name, entry: { ...rest, enabled: false }, scripts: [] }), safeName(String(id)));
      }
    }, 'hook');
    this.single(tool, `${top}/permissions.json`, () => {
      const data = this.data({ tool, kind: 'permission', name: 'permissions.json', path: `${top}/permissions.json` }, 'permissions.json');
      if (data) this.permissions(tool, `${top}/permissions.json`, rulesOfOurs(data.rules));
    }, 'permission');
    this.single(tool, `${top}/preferences.json`, () => {
      const data = this.data({ tool, kind: 'memory', name: 'preferences.json', path: `${top}/preferences.json` }, 'preferences.json');
      const notes = data ? textField(data, 'notes') : undefined;
      if (notes) this.file({ tool, kind: 'memory', name: 'notes', path: `${top}/preferences.json`, part: 'notes', notes: [{ key: 'memoryNotes' }] }, 'my-notes', () => ruleToSteering(notes, this.shown(`${top}/preferences.json`), 'none'));
    }, 'memory');
    this.single(tool, `${top}/keybindings.json`, () => this.cannot({ tool, kind: 'key', name: 'keybindings.json', path: `${top}/keybindings.json` }, { key: 'keysInDesktop' }), 'key');
  }

  // -- Everything else ----------------------------------------------------------------

  private others(): void {
    for (const place of OTHER_PLACES) {
      if (this.isHome && /^\.(?:github|opencode)\//.test(place.path)) continue;
      const is = this.files.kind(place.path);
      if (!is || this.covered.has(place.path) || (is === 'folder' && !this.files.names(place.path).length)) continue;
      this.cover(place.path);
      this.cannot({ tool: place.tool, kind: 'other', name: basename(place.path), path: place.path }, { key: place.note });
    }
    for (const { tool, path } of TOOL_FOLDERS) {
      if (this.files.kind(path) !== 'folder') continue;
      let count = 0;
      const unknown = (inner: string, key: 'unknownFile' | 'notRead'): void => {
        if (++count <= NAMED_FILES) this.cannot({ tool, kind: 'other', name: inner.slice(path.length + 1), path: inner }, { key });
      };
      const visit = (folder: string): void => {
        for (const name of this.files.names(folder)) {
          const inner = `${folder}/${name}`;
          if (this.covered.has(inner) || isToolData(name)) continue;
          // A link that was not followed yet, a file, or a folder with something of ours in it
          const holds = this.files.kind(inner) === 'folder' && [...this.covered].some(known => known.startsWith(`${inner}/`));
          if (holds) visit(inner);
          else unknown(inner, folder === path ? 'unknownFile' : 'notRead');
        }
      };
      visit(path);
      if (count > NAMED_FILES) this.cannot({ tool, kind: 'other', name: `+${count - NAMED_FILES}`, path }, { key: 'tooMany', params: { count: String(count), limit: String(NAMED_FILES) } });
    }
  }
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const DATA_NAMES = TOOL_DATA.map(name => new RegExp(`^${name.split('*').map(escape).join('.*')}$`));
export const isToolData = (name: string): boolean => DATA_NAMES.some(pattern => pattern.test(name.toLowerCase()));

/** `a/./b/../c` → `a/c`; `null` when it leaves the folder */
export function normal(path: string): string | null {
  const out: string[] = [];
  for (const part of path.replace(/\\/g, '/').split('/')) {
    if (part === '' || part === '.') continue;
    if (part !== '..') out.push(part);
    else if (!out.length) return null;
    else out.pop();
  }
  return out.length ? out.join('/') : null;
}

const looseToYaml = (text: string): string => {
  const { data, body } = readFrontMatter(text);
  return `---\n${Object.entries(data).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join('\n')}\n---\n${body}`;
};

/** Settings that have a place of their own here, or none */
function settingNote(key: string): SetupNote {
  const name = key.toLowerCase();
  if (/(?:^|\.)(?:model|models|provider|small_model|effort|reasoning)|model_|_model|provider|reasoning|effort/.test(name)) return { key: 'chooseModel' };
  if (/plugin|marketplace|extension/.test(name)) return { key: 'pluginsPage' };
  if (/apikey|auth|credential|login|token$/.test(name)) return { key: 'signIn' };
  if (/^env$|environment/.test(name)) return { key: 'environment' };
  if (/theme|statusline|status_line|spinner|outputstyle|output_style|^ui$|layout|sound|editormode|vim|animations|terminal/.test(name)) return { key: 'nothingLike' };
  return { key: 'unknownSetting', params: { name: key } };
}

/** Looks, and says what taking each item over would write */
export const lookAtSetup = (context: SetupContext): Looked => new Look(context).run();

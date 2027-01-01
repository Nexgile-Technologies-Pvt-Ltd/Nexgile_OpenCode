/**
 * CTL-14: which plugins an organisation lets its work use (docs/cloud/plugin-rules.md). Everything that loads a part of a plugin goes through
 * `listPluginFolders` (roots.ts), and that asks here, so a plugin that is not allowed has no skill, command, agent, hook, source or instruction, whatever
 * way it came into the workspace.
 *
 * - In a workspace of the cloud its runner says the rules (`apps/cloud-runner/src/plugins`), on a computer the app says those of the organisation whose
 *   repository a chat works in. Where nobody says any, nothing changes.
 * - A plugin on the list is pinned: it is read from the copy that the host got from the platform and whose files are the ones that an administrator took
 *   over. A folder of the same name in the workspace is not read. A copy in which a file changed is not used either, and the host gets to know it.
 * - The sets of rules (CTL-6) say more for the chats they hold for: only some plugins (`plugins`), or some that are always there (`givenPlugins`).
 */
import { matchesGlob } from '../managed-settings/match.ts';
import { marketplaceAddressKey } from '../marketplaces/address.ts';
import { rulesOfSession, saidBySets } from '../rule-sets/in-force.ts';
import { readPluginContent, type PluginContent } from './content.ts';
import { readPluginManifest } from './manifest.ts';
import { toPluginName } from './paths.ts';
import type { ListedHere, PluginHeldBack, PluginInstallRecord, PluginStanding } from './types.ts';

/** A plugin on the list, in the version that an administrator took over. */
export interface ListedPlugin {
  id: string;
  name: string;
  standing: PluginStanding;
  description: string;
  version: string | null;
  /** Counts the versions that the organisation has of it. */
  number: number;
  /** `readPluginContent` of its files. */
  contentHash: string;
}

/** A plugin that nobody may use: by its name, by where it comes from, and by the files that are known of it. */
export interface ForbiddenPlugin {
  name: string | null;
  address: string | null;
  files: readonly string[];
}

export interface PluginRules {
  which: 'all' | 'list' | 'none';
  /** The organisation's name, for a sentence. */
  organization: string;
  plugins: readonly ListedPlugin[];
  forbidden: readonly ForbiddenPlugin[];
  /** Addresses of marketplaces that nobody may use. */
  forbiddenMarketplaces: readonly string[];
  /** Nobody knows yet what the organisation says, so nothing is used. */
  unknown?: true;
}

export interface PluginRuleSource {
  /** What holds here; null: nothing. Inside `forChat` (rule-sets/in-force.ts): for that chat. */
  rules(workspaceRoot: string | undefined): PluginRules | null;
  /** The folder in which the host keeps its copy of this version; null: it is not there yet. */
  copyOf(plugin: ListedPlugin): string | null;
  /** A file of the copy is not the one that the organisation took over. */
  changed?(plugin: ListedPlugin): void;
  /** Somebody installs it now: fetches the copy when it is not there, and says whether it is. */
  ready?(plugin: ListedPlugin): Promise<boolean>;
}

let source: PluginRuleSource | null = null;
export function setPluginRuleSource(next: PluginRuleSource | null): void {
  source = next;
}
/** Whether the copy of a plugin on the list is there for the one who installs it now. */
export const isCopyReady = async (plugin: ListedPlugin): Promise<boolean> => (source?.copyOf(plugin) ?? null) !== null || ((await source?.ready?.(plugin)) ?? false);
export const pluginRules = (workspaceRoot?: string): PluginRules | null => source?.rules(workspaceRoot) ?? null;

/** Whether anybody says anything about plugins here; where not, all of them are as they lie. */
export const hasPluginRules = (workspaceRoot: string): boolean => pluginRules(workspaceRoot) !== null || rulesOfSession(null).plugins !== undefined;

/** Whether anybody says which plugins may be used here, so that one which nobody can look at is not. */
export function restrictsPlugins(workspaceRoot?: string): boolean {
  const rules = pluginRules(workspaceRoot);
  return rulesOfSession(null).plugins !== undefined || (rules !== null && (rules.which !== 'all' || rules.forbidden.length > 0 || rules.forbiddenMarketplaces.length > 0));
}

const STRICTNESS = { all: 0, list: 1, none: 2 } as const;

/** What holds where several organisations say something, as on the computer of somebody who works for two: for each plugin the stricter one counts. */
export function joinPluginRules(all: readonly PluginRules[]): PluginRules | null {
  if (all.length < 2) return all[0] ?? null;
  const allows = ({ which, plugins, forbidden }: PluginRules, one: ListedPlugin): boolean => {
    if (which === 'all') return !forbidden.some(({ name }) => name !== null && isPlugin(one.name, name));
    return which === 'list' && plugins.some(({ name, contentHash }) => name === one.name && contentHash === one.contentHash);
  };
  const plugins = new Map<string, ListedPlugin>();
  for (const rules of all) {
    for (const plugin of rules.plugins) {
      const before = plugins.get(plugin.name);
      if (before && (before.standing === 'everybody' || plugin.standing !== 'everybody')) continue;
      if (all.every((other) => other === rules || allows(other, plugin))) plugins.set(plugin.name, plugin);
    }
  }
  return {
    which: all.map(({ which }) => which).reduce((a, b) => (STRICTNESS[a] >= STRICTNESS[b] ? a : b)),
    organization: all.map(({ organization }) => organization).join(' and '),
    plugins: [...plugins.values()],
    forbidden: all.flatMap(({ forbidden }) => forbidden),
    forbiddenMarketplaces: all.flatMap(({ forbiddenMarketplaces }) => forbiddenMarketplaces),
    ...(all.some(({ unknown }) => unknown) && { unknown: true as const }),
  };
}

/** A plugin's folder as it lies in a workspace. */
export interface LyingPlugin {
  name: string;
  path: string;
  record?: PluginInstallRecord;
}
export interface JudgedPlugin extends LyingPlugin {
  enabled: boolean;
  /** Why it is not used. */
  heldBack?: PluginHeldBack;
  /** It is the organisation's own version of it. */
  listed?: ListedHere;
}

const contentAt = (path: string): PluginContent | null => {
  try {
    return readPluginContent(path);
  } catch {
    return null;
  }
};

const isPlugin = (a: string, b: string) => a.toLowerCase() === b.toLowerCase() || toPluginName(a) === toPluginName(b);

/** A folder of a forbidden repository is forbidden too. */
const isPlaceIn = (keys: readonly string[], address: string): boolean => {
  const forbidden = marketplaceAddressKey(address);
  return keys.some((key) => key === forbidden || key.startsWith(`${forbidden}/`));
};

/** The addresses that a place stands for: the repository, and the folder in it. */
const keysOf = ({ url, path }: { url: string; path?: string }): string[] => [marketplaceAddressKey(url), ...(path ? [`${marketplaceAddressKey(url)}/${path}`.toLowerCase()] : [])];

/** Why nothing is fetched from there, before anybody asks there; undefined when it may be. What is in it is judged when it is here. */
export function placeRefusal(workspaceRoot: string, place: { url: string; path?: string }): string | undefined {
  const rules = pluginRules(workspaceRoot);
  if (!rules) return undefined;
  const keys = keysOf(place);
  return rules.forbiddenMarketplaces.some((one) => isPlaceIn(keys, one)) || rules.forbidden.some(({ address }) => address !== null && isPlaceIn(keys, address))
    ? `${rules.organization} has forbidden the plugins of ${place.url}.`
    : undefined;
}

/** Which of the forbidden plugins this folder holds, under whatever name. */
export function forbiddenHere({ forbidden, forbiddenMarketplaces }: Pick<PluginRules, 'forbidden' | 'forbiddenMarketplaces'>, { name, path, record }: LyingPlugin): 'plugin' | 'marketplace' | null {
  if (forbidden.length === 0 && forbiddenMarketplaces.length === 0) return null;
  const from = record?.source;
  const keys = from && (from.type === 'git' || from.type === 'marketplace') && from.url ? keysOf({ url: from.url, ...(from.path && { path: from.path }) }) : [];
  if (forbiddenMarketplaces.some((one) => isPlaceIn(keys, one))) return 'marketplace';
  const { declaredName } = readPluginManifest(path);
  const names = [name, ...(declaredName ? [declaredName] : []), ...(from?.type === 'marketplace' && from.plugin ? [from.plugin] : [])];
  if (forbidden.some((one) => (one.name !== null && names.some((own) => isPlugin(own, one.name!))) || (one.address !== null && isPlaceIn(keys, one.address)))) return 'plugin';
  const known = forbidden.filter(({ files }) => files.length > 0);
  if (known.length === 0) return null;
  const content = contentAt(path);
  if (!content) return 'plugin';
  // Under another name, or with a few files changed, it is still that plugin: half of what is known of it is enough
  const own = new Set(content.files.values());
  return known.some(({ files }) => files.filter((hash) => own.has(hash)).length * 2 >= files.length) ? 'plugin' : null;
}

/** The plugins that lie in a workspace, and those of the organisation that are there for it, each with whether it is used. `wanted`: only the one of this name. */
export function judgePlugins(workspaceRoot: string, all: readonly LyingPlugin[], records: Readonly<Record<string, PluginInstallRecord>>, wanted?: string): JudgedPlugin[] {
  const isAsked = (name: string) => wanted === undefined || name === wanted;
  const lying = all.filter(({ name }) => isAsked(name));
  const rules = pluginRules(workspaceRoot);
  const { plugins: only, givenPlugins: always } = rulesOfSession(null);
  const asBefore = (one: LyingPlugin): JudgedPlugin => ({ ...one, enabled: one.record?.enabled ?? true });
  if (!rules && !only) return lying.map(asBefore);

  const by = rules?.organization ?? '';
  const held = (one: LyingPlugin, why: PluginHeldBack['why'], who = by): JudgedPlugin => ({ ...one, enabled: false, heldBack: { why, by: who } });
  const out = new Map<string, JudgedPlugin>();
  for (const one of lying) out.set(one.name, judgeOwn(one));
  for (const plugin of rules?.which === 'none' ? [] : rules?.plugins ?? []) {
    if (!isAsked(plugin.name)) continue;
    const judged = judgeListed(plugin);
    if (judged) out.set(plugin.name, judged);
  }
  // Installed from the list, which does not have it any more
  for (const [name, record] of Object.entries(records)) {
    if (!rules || !isAsked(name) || record.source.type !== 'organization' || rules.plugins.some((one) => one.name === name)) continue;
    const why = rules.unknown ? 'unknown' : rules.which === 'none' ? 'none' : rules.forbidden.some((one) => one.name !== null && isPlugin(one.name, name)) ? 'forbidden' : 'taken';
    out.set(name, held({ name, path: '', record }, why));
  }
  return [...out.values()].map((one) => {
    if (one.heldBack || !only || only.some((entry) => matchesGlob(entry, one.name))) return one;
    return { ...held(one, 'set', saidBySets(null, 'plugins')), ...(one.listed && { listed: one.listed }) };
  }).sort((a, b) => (a.name < b.name ? -1 : 1));

  function judgeOwn(one: LyingPlugin): JudgedPlugin {
    if (!rules) return asBefore(one);
    if (rules.which === 'none') return held(one, rules.unknown ? 'unknown' : 'none');
    if (rules.which === 'list') return held(one, rules.plugins.some(({ name }) => name === one.name) ? 'changed' : forbiddenHere(rules, one) ? 'forbidden' : 'not_listed');
    const forbidden = forbiddenHere(rules, one);
    return forbidden ? held(one, forbidden === 'plugin' ? 'forbidden' : 'forbidden_marketplace') : asBefore(one);
  }

  /** Null: the workspace does not have it, or something else of its name that it may use. */
  function judgeListed(plugin: ListedPlugin): JudgedPlugin | null {
    const own = lying.find(({ name }) => name === plugin.name);
    const record = records[plugin.name];
    const isGiven = plugin.standing === 'everybody' || always?.includes(plugin.name) === true;
    if (!isGiven && record?.source.type !== 'organization' && !(own && contentAt(own.path)?.hash === plugin.contentHash)) return null;
    const listed = { id: plugin.id, standing: plugin.standing, number: plugin.number, version: plugin.version, organization: by, isGiven };
    const path = source?.copyOf(plugin) ?? null;
    const { customization: _, ...plain } = record ?? { enabled: true, installedAt: 0, updatedAt: 0, source: { type: 'organization' as const, id: plugin.id, organization: by } };
    const one: LyingPlugin = { name: plugin.name, path: path ?? '', record: isGiven || !record ? plain : record };
    if (path === null) return { ...held(one, 'missing'), listed };
    if (contentAt(path)?.hash !== plugin.contentHash) {
      source?.changed?.(plugin);
      return { ...held(one, 'changed'), listed };
    }
    return { ...one, enabled: isGiven || (record?.enabled ?? true), listed };
  }
}

/** Why a plugin is not used, as a sentence for a person and for an agent. */
export function heldBackSentence(name: string, { why, by }: PluginHeldBack): string {
  switch (why) {
    case 'none': return `${by} does not allow plugins.`;
    case 'not_listed': return `${by} allows only the plugins on its list, and "${name}" is not on it.`;
    case 'taken': return `${by} has taken the plugin "${name}" off its list.`;
    case 'forbidden': return `${by} has forbidden the plugin "${name}".`;
    case 'forbidden_marketplace': return `${by} has forbidden the marketplace that "${name}" comes from.`;
    case 'changed': return `A file of "${name}" is not the one that ${by} looked at, so it is not used.`;
    case 'missing': return `The copy of "${name}" that ${by} gives out is not here yet.`;
    case 'set': return `The rules of this chat do not allow the plugin "${name}"${by}.`;
    case 'unknown': return `It is not known yet which plugins ${by} allows.`;
  }
}

/** Why a plugin is not installed here, as an error for a person; undefined when it may. `hashOf`: that of the files that are to be installed. */
export function installRefusal(workspaceRoot: string, folder: LyingPlugin, hashOf: () => string): string | undefined {
  const rules = pluginRules(workspaceRoot);
  if (!rules) return undefined;
  const by = rules.organization;
  if (rules.which === 'none') return heldBackSentence(folder.name, { why: rules.unknown ? 'unknown' : 'none', by });
  const forbidden = forbiddenHere(rules, folder);
  if (forbidden) return heldBackSentence(folder.name, { why: forbidden === 'plugin' ? 'forbidden' : 'forbidden_marketplace', by });
  const listed = rules.plugins.find(({ name }) => name === folder.name);
  if (listed?.standing === 'everybody') return `${by} gives "${listed.name}" to everybody already.`;
  if (rules.which === 'all') return undefined;
  if (!listed) return `${heldBackSentence(folder.name, { why: 'not_listed', by })} An administrator can add it.`;
  return listed.contentHash === hashOf() ? undefined : `These are not the files of "${listed.name}"${listed.version ? ` ${listed.version}` : ''} that ${by} looked at. Install it from the list of ${by}.`;
}

/** The plugin on the list that `name` stands for, when it can be installed here. */
export const listedPlugin = (workspaceRoot: string, name: string): { plugin: ListedPlugin; organization: string } | null => {
  const rules = pluginRules(workspaceRoot);
  const plugin = rules?.which === 'none' ? undefined : rules?.plugins.find((one) => one.name === name);
  return rules && plugin ? { plugin, organization: rules.organization } : null;
};

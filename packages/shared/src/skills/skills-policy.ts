/**
 * The organisation's skills policy (SKL-04, #181). Browser-safe: the renderer
 * uses the types and `policyRestricts`.
 *
 * Ported from the Coding Agent's `packages/types/src/skills-policy.ts` and
 * `src/services/skills/skillsPolicy.ts` (f23a485). The reference reads a
 * `skills-policy.json` beside the machine licence; OpenCode takes the same
 * object from its managed settings (#79) under the key `skillsPolicy`, so it
 * is deployed like every other managed setting (MDM, Group Policy, the Linux
 * policy file) and shown in Settings → Enterprise.
 *
 * Every key is optional; a key left out allows what it would stop. The value
 * is strict: an unknown key or a wrong type makes the whole policy unusable,
 * and a policy that is present but cannot be used FAILS CLOSED (no install,
 * no catalog, no `!`cmd``, no skill MCP server). Skills already on disk keep
 * loading, so a typo stops new things and never takes away what works.
 */

/** What `scanBeforeInstall` may say */
export const SKILLS_POLICY_SCAN_LEVELS = ['block-high', 'warn', 'off'] as const;
export type SkillsPolicyScanLevel = (typeof SKILLS_POLICY_SCAN_LEVELS)[number];

/** One entry of `allowedSources`: a GitHub owner, one repository (`owner/repo`), or a git URL glob (SKL-06) */
export type SkillsPolicyAllowedSource = { githubOwner: string } | { githubRepo: string } | { gitUrl: string };

/**
 * One organisation skills repository (SKL-06): a folder of skills in a git
 * repository, synced with the person's own `git`.
 */
export interface SkillsRepository {
  url: string;
  /** Branch or tag (default `main`) */
  ref?: string;
  /** Folder of skills inside the repository (default `skills`; `.` for its root) */
  path?: string;
  requireSignedCommits?: boolean;
  allowedSigners?: string;
}

export interface SkillsPolicy {
  $schema?: string;
  /** Only `1` */
  version?: 1;
  /** `false` turns a catalog of the Skills Marketplace off: no request is made at all */
  catalogs?: { official?: boolean; community?: boolean };
  /** `false` hides Add from GitHub URL and refuses an install from a link */
  installFromUrl?: boolean;
  /** When present, the only sources a skill may be installed from. An empty list allows none. */
  allowedSources?: SkillsPolicyAllowedSource[];
  /** Skill names, with `*` and `?`, that are never loaded, installed or created */
  forbiddenSkills?: string[];
  /** Skills that no switch may turn off */
  requiredSkills?: string[];
  /** `false`: no skill a repository brings is loaded, only global, workspace and plugin skills */
  allowProjectSkills?: boolean;
  /** `false`: no `!`cmd`` in a skill or command ever runs (SKL-07) */
  allowSkillShell?: boolean;
  /** Whether a skill is scanned before it is installed, and what High findings do */
  scanBeforeInstall?: SkillsPolicyScanLevel;
  /** `false`: no MCP server a skill declares starts (MCP-11) */
  allowSkillMcp?: boolean;
  /** The organisation's skills repositories (SKL-06); `[]` turns the feature off */
  skillsRepositories?: SkillsRepository[];
  /** `false`: no skill of a Nexgile Cloud Skills Library is fetched or loaded (SAG-03) */
  librarySkills?: boolean;
}

export const SKILLS_POLICY_KEYS = [
  '$schema',
  'version',
  'catalogs',
  'installFromUrl',
  'allowedSources',
  'forbiddenSkills',
  'requiredSkills',
  'allowProjectSkills',
  'allowSkillShell',
  'scanBeforeInstall',
  'allowSkillMcp',
  'skillsRepositories',
  'librarySkills',
] as const satisfies ReadonlyArray<keyof SkillsPolicy>;

/** How the managed setting holds it: the policy, or why it cannot be used */
export type ManagedSkillsPolicy = { policy: SkillsPolicy } | { failedClosed: string };

// ============================================================
// Parsing (strict, like the reference's zod schema)
// ============================================================

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A registry or plist list: an object with numeric names, in order */
function listOf(value: unknown): unknown[] | undefined {
  if (Array.isArray(value)) return value;
  if (isRecord(value) && Object.keys(value).every(key => /^\d+$/.test(key))) {
    return Object.keys(value).sort((a, b) => Number(a) - Number(b)).map(key => value[key]);
  }
  return undefined;
}

/** A boolean, or a registry DWORD 0 / 1 */
function boolOf(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (value === 0 || value === 1) return value === 1;
  return undefined;
}

function unknownKeys(record: Record<string, unknown>, allowed: readonly string[], where: string): string | undefined {
  const extra = Object.keys(record).filter(key => !allowed.includes(key));
  if (extra.length === 0) return undefined;
  const what = `unknown key${extra.length === 1 ? '' : 's'} ${extra.map(key => `"${key}"`).join(', ')}`;
  return where ? `${where}: ${what}` : what;
}

/**
 * Parse a skills policy. Accepts the object, or a JSON string of it (some MDM
 * tools only offer text fields). Strict: any problem fails the whole policy.
 */
export function parseSkillsPolicy(raw: unknown): { ok: true; policy: SkillsPolicy } | { ok: false; reason: string } {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value.charCodeAt(0) === 0xfeff ? value.slice(1) : value);
    } catch (error) {
      return { ok: false, reason: `it is not valid JSON (${error instanceof Error ? error.message : String(error)})` };
    }
  }
  if (!isRecord(value)) return { ok: false, reason: '(root): expected an object' };
  const problems: string[] = [];
  const policy: SkillsPolicy = {};
  const top = unknownKeys(value, SKILLS_POLICY_KEYS, '');
  if (top) problems.push(top);

  const bool = (key: 'installFromUrl' | 'allowProjectSkills' | 'allowSkillShell' | 'allowSkillMcp' | 'librarySkills') => {
    if (value[key] === undefined) return;
    const parsed = boolOf(value[key]);
    if (parsed === undefined) problems.push(`${key}: expected a boolean`);
    else policy[key] = parsed;
  };
  const names = (key: 'forbiddenSkills' | 'requiredSkills') => {
    if (value[key] === undefined) return;
    const list = listOf(value[key]);
    if (!list || !list.every(item => typeof item === 'string' && item.length > 0)) problems.push(`${key}: expected a list of names`);
    else policy[key] = list as string[];
  };

  if (value.$schema !== undefined) {
    if (typeof value.$schema !== 'string') problems.push('$schema: expected a string');
    else policy.$schema = value.$schema;
  }
  if (value.version !== undefined) {
    if (value.version !== 1) problems.push('version: unsupported version');
    else policy.version = 1;
  }
  if (value.catalogs !== undefined) {
    if (!isRecord(value.catalogs)) problems.push('catalogs: expected an object');
    else {
      const extra = unknownKeys(value.catalogs, ['official', 'community'], 'catalogs');
      if (extra) problems.push(extra);
      const catalogs: NonNullable<SkillsPolicy['catalogs']> = {};
      for (const key of ['official', 'community'] as const) {
        if (value.catalogs[key] === undefined) continue;
        const parsed = boolOf(value.catalogs[key]);
        if (parsed === undefined) problems.push(`catalogs.${key}: expected a boolean`);
        else catalogs[key] = parsed;
      }
      policy.catalogs = catalogs;
    }
  }
  bool('installFromUrl');
  bool('allowProjectSkills');
  bool('allowSkillShell');
  bool('allowSkillMcp');
  bool('librarySkills');
  names('forbiddenSkills');
  names('requiredSkills');
  if (value.scanBeforeInstall !== undefined) {
    if (!(SKILLS_POLICY_SCAN_LEVELS as readonly unknown[]).includes(value.scanBeforeInstall)) {
      problems.push(`scanBeforeInstall: expected ${SKILLS_POLICY_SCAN_LEVELS.map(level => `"${level}"`).join(', ')}`);
    } else policy.scanBeforeInstall = value.scanBeforeInstall as SkillsPolicyScanLevel;
  }
  if (value.allowedSources !== undefined) {
    const list = listOf(value.allowedSources);
    if (!list) problems.push('allowedSources: expected a list');
    else {
      const sources: SkillsPolicyAllowedSource[] = [];
      list.forEach((entry, index) => {
        const where = `allowedSources.${index}`;
        if (!isRecord(entry)) return problems.push(`${where}: expected an object`);
        const keys = Object.keys(entry);
        if (keys.length !== 1) return problems.push(`${where}: expected one of githubOwner, githubRepo or gitUrl`);
        const [key] = keys as [string];
        const text = entry[key];
        if (typeof text !== 'string' || !text) return problems.push(`${where}.${key}: expected text`);
        if (key === 'githubOwner') sources.push({ githubOwner: text });
        else if (key === 'githubRepo') {
          if (!/^[^/\s]+\/[^/\s]+$/.test(text)) problems.push(`${where}.githubRepo: expected "owner/repo"`);
          else sources.push({ githubRepo: text });
        } else if (key === 'gitUrl') sources.push({ gitUrl: text });
        else problems.push(`${where}: unknown key "${key}"`);
      });
      policy.allowedSources = sources;
    }
  }
  if (value.skillsRepositories !== undefined) {
    const list = listOf(value.skillsRepositories);
    if (!list) problems.push('skillsRepositories: expected a list');
    else {
      const repos: SkillsRepository[] = [];
      list.forEach((entry, index) => {
        const where = `skillsRepositories.${index}`;
        if (!isRecord(entry)) return problems.push(`${where}: expected an object`);
        const extra = unknownKeys(entry, ['url', 'ref', 'path', 'requireSignedCommits', 'allowedSigners'], where);
        if (extra) problems.push(extra);
        if (typeof entry.url !== 'string' || !entry.url) return problems.push(`${where}.url: expected text`);
        const repo: SkillsRepository = { url: entry.url };
        for (const key of ['ref', 'path', 'allowedSigners'] as const) {
          if (entry[key] === undefined) continue;
          if (typeof entry[key] !== 'string' || !entry[key]) problems.push(`${where}.${key}: expected text`);
          else repo[key] = entry[key] as string;
        }
        if (entry.requireSignedCommits !== undefined) {
          const parsed = boolOf(entry.requireSignedCommits);
          if (parsed === undefined) problems.push(`${where}.requireSignedCommits: expected a boolean`);
          else repo.requireSignedCommits = parsed;
        }
        repos.push(repo);
      });
      policy.skillsRepositories = repos;
    }
  }
  return problems.length > 0 ? { ok: false, reason: problems.join('; ') } : { ok: true, policy };
}

// ============================================================
// Decision
// ============================================================

/**
 * Whether a skill name matches a policy pattern: `*` is any run of characters,
 * `?` exactly one, the whole name must match. Case-sensitive.
 */
export function skillNameMatchesPattern(pattern: string, name: string): boolean {
  const body = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${body}$`, 's').test(name);
}

export type SkillsPolicyState =
  | { kind: 'none' }
  | { kind: 'policy'; file: string; policy: SkillsPolicy }
  | { kind: 'failedClosed'; file: string; reason: string };

export const NO_SKILLS_POLICY: SkillsPolicyState = { kind: 'none' };

/** The state of a managed setting value, `location` naming where it came from */
export function skillsPolicyStateOf(value: ManagedSkillsPolicy | undefined, location = 'managed settings'): SkillsPolicyState {
  if (!value) return NO_SKILLS_POLICY;
  return 'failedClosed' in value
    ? { kind: 'failedClosed', file: location, reason: value.failedClosed }
    : { kind: 'policy', file: location, policy: value.policy };
}

/** What the policy decides, in the terms its callers ask */
export interface SkillsPolicyDecision {
  /** Set when the policy is present but cannot be used */
  failedClosed?: { file: string; reason: string };
  catalogs: { official: boolean; community: boolean };
  installFromUrl: boolean;
  /** Whether anything may be installed or created at all (false when the policy failed closed) */
  installAllowed: boolean;
  allowProjectSkills: boolean;
  allowSkillShell: boolean;
  allowSkillMcp: boolean;
  /** As written; undefined leaves the default (`warn`) */
  scanBeforeInstall?: SkillsPolicyScanLevel;
  isForbidden(name: string): boolean;
  isRequired(name: string): boolean;
  /** Whether an install may come from this GitHub owner or repository (case-insensitive) */
  isSourceAllowed(source: { githubOwner?: string; githubRepo?: string }): boolean;
  /** Whether an organisation skills repository may be contacted (SKL-06) */
  isGitUrlAllowed(url: string): boolean;
  /** Whether a Skills Library of the signed-in cloud account is synced and loaded (SAG-03; on unless `false`) */
  allowLibrarySkills: boolean;
  skillsRepositories?: SkillsRepository[];
}

/**
 * A URL without the credentials it may carry: all of an `https://` URL's
 * `user[:password]@`, and any `user:password@` of another scheme. An SSH URL's
 * plain user (`ssh://git@host/…`) is kept.
 */
export function withoutUserInfo(url: string): string {
  return url.replace(/^(https?:\/\/)[^/@]*@/i, '$1').replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@:]*:[^/@]*@/i, '$1');
}

function githubRepoOf(url: string): { githubOwner: string; githubRepo: string } | undefined {
  const match =
    /^https:\/\/github\.com\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url) ??
    /^ssh:\/\/git@github\.com(?::\d+)?\/([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url) ??
    /^git@github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url);
  return match ? { githubOwner: match[1]!, githubRepo: `${match[1]}/${match[2]}` } : undefined;
}

function gitUrlMatches(pattern: string, url: string): boolean {
  const body = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${body}$`, 's').test(url);
}

export function evaluateSkillsPolicy(state: SkillsPolicyState): SkillsPolicyDecision {
  if (state.kind === 'failedClosed') {
    return {
      failedClosed: { file: state.file, reason: state.reason },
      catalogs: { official: false, community: false },
      installFromUrl: false,
      installAllowed: false,
      allowProjectSkills: true,
      allowSkillShell: false,
      allowSkillMcp: false,
      isForbidden: () => false,
      isRequired: () => false,
      isSourceAllowed: () => false,
      isGitUrlAllowed: () => false,
      allowLibrarySkills: false,
    };
  }
  const policy: SkillsPolicy = state.kind === 'policy' ? state.policy : {};
  const forbidden = policy.forbiddenSkills ?? [];
  const required = policy.requiredSkills ?? [];
  const allowedSources = policy.allowedSources;
  const isSourceAllowed = (source: { githubOwner?: string; githubRepo?: string }): boolean => {
    if (!allowedSources) return true;
    const repo = source.githubRepo?.toLowerCase();
    const owner = (source.githubOwner ?? source.githubRepo?.split('/')[0])?.toLowerCase();
    return allowedSources.some(rule =>
      'githubOwner' in rule
        ? owner !== undefined && rule.githubOwner.toLowerCase() === owner
        : 'githubRepo' in rule
          ? repo !== undefined && rule.githubRepo.toLowerCase() === repo
          : false);
  };
  return {
    catalogs: {
      official: policy.catalogs?.official !== false,
      community: policy.catalogs?.community !== false,
    },
    installFromUrl: policy.installFromUrl !== false,
    installAllowed: true,
    allowProjectSkills: policy.allowProjectSkills !== false,
    allowSkillShell: policy.allowSkillShell !== false,
    allowSkillMcp: policy.allowSkillMcp !== false,
    ...(policy.scanBeforeInstall ? { scanBeforeInstall: policy.scanBeforeInstall } : {}),
    isForbidden: name => forbidden.some(pattern => skillNameMatchesPattern(pattern, name)),
    isRequired: name => required.some(pattern => skillNameMatchesPattern(pattern, name)),
    isSourceAllowed,
    isGitUrlAllowed: url => {
      if (!allowedSources) return true;
      const shown = withoutUserInfo(url);
      const github = githubRepoOf(shown);
      return allowedSources.some(rule => 'gitUrl' in rule && gitUrlMatches(rule.gitUrl, shown))
        || (github !== undefined && isSourceAllowed(github));
    },
    allowLibrarySkills: policy.librarySkills !== false,
    ...(policy.skillsRepositories ? { skillsRepositories: policy.skillsRepositories } : {}),
  };
}

/**
 * `scanBeforeInstall` with the default: `warn` when unset, `block-high` when the
 * policy failed closed.
 */
export function scanLevelOf(decision: Pick<SkillsPolicyDecision, 'failedClosed' | 'scanBeforeInstall'>): SkillsPolicyScanLevel {
  return decision.failedClosed ? 'block-high' : (decision.scanBeforeInstall ?? 'warn');
}

// ============================================================
// What Settings → Skills and the marketplace show
// ============================================================

export type SkillsPolicyBlockReason = 'forbidden' | 'projectSkills';

export interface SkillsPolicySummary {
  /** Where the policy came from, when there is one */
  file?: string;
  /** Why it cannot be used: installing skills is off until it is fixed */
  failedClosed?: string;
  catalogs: { official: boolean; community: boolean };
  installFromUrl: boolean;
  allowProjectSkills: boolean;
  allowSkillShell: boolean;
  allowSkillMcp: boolean;
  scanBeforeInstall?: SkillsPolicyScanLevel;
  allowedSources?: SkillsPolicyAllowedSource[];
  forbiddenSkills: string[];
  requiredSkills: string[];
  /** The skills it keeps out of this folder's list */
  blocked: Array<{ name: string; path: string; reason: SkillsPolicyBlockReason }>;
  /** `requiredSkills` names no skill on this machine has */
  missingRequired: string[];
}

export function summarizeSkillsPolicy(
  state: SkillsPolicyState,
  blocked: SkillsPolicySummary['blocked'] = [],
  missingRequired: string[] = [],
): SkillsPolicySummary {
  const decision = evaluateSkillsPolicy(state);
  const policy = state.kind === 'policy' ? state.policy : {};
  return {
    ...(state.kind !== 'none' ? { file: state.file } : {}),
    ...(state.kind === 'failedClosed' ? { failedClosed: state.reason } : {}),
    catalogs: decision.catalogs,
    installFromUrl: decision.installFromUrl,
    allowProjectSkills: decision.allowProjectSkills,
    allowSkillShell: decision.allowSkillShell,
    allowSkillMcp: decision.allowSkillMcp,
    ...(decision.scanBeforeInstall ? { scanBeforeInstall: decision.scanBeforeInstall } : {}),
    ...(policy.allowedSources ? { allowedSources: policy.allowedSources } : {}),
    forbiddenSkills: policy.forbiddenSkills ?? [],
    requiredSkills: policy.requiredSkills ?? [],
    blocked,
    missingRequired,
  };
}

/** Whether a summary says the policy turns anything off or keeps anything out */
export function policyRestricts(policy: SkillsPolicySummary | undefined): boolean {
  if (!policy?.file) return false;
  return policy.failedClosed !== undefined
    || !policy.catalogs.official
    || !policy.catalogs.community
    || !policy.installFromUrl
    || !policy.allowProjectSkills
    || !policy.allowSkillShell
    || !policy.allowSkillMcp
    || policy.scanBeforeInstall !== undefined
    || policy.allowedSources !== undefined
    || policy.forbiddenSkills.length > 0
    || policy.requiredSkills.length > 0;
}

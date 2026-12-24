/**
 * Per-project environment (PRJ-07): variables and secrets every command of the
 * project's sessions gets, plus the setup and run commands and the base port.
 *
 * Variables (name and value) and the *names* of secrets live in the project's
 * config.json. Secret values live only in the credential store, as one entry per
 * project (`project_secrets::{workspaceId}::{projectId}`, a JSON map), so they never
 * reach config.json, the renderer or a log.
 *
 * The validation and the address reader are pure (no fs, no credentials), so the
 * renderer uses the same rules as the server.
 */

import { endAtWideMark } from '../utils/written-address.ts';
import type { CredentialId, StoredCredential } from '../credentials/types.ts';
import { SECRET_ENV_NAMES_ENV } from '../sandbox/command-env.ts';
import type { ProjectConfig, ProjectEnvironment, ProjectEnvironmentInput, ProjectEnvVariable } from './types.ts';

/** A POSIX-style variable name: letters, digits and _, not starting with a digit. */
export const PROJECT_ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const MAX_PROJECT_ENV_ENTRIES = 100;
const MAX_NAME_LENGTH = 128;
const MAX_VALUE_LENGTH = 32_768;
const MAX_COMMAND_LENGTH = 4_000;

/** Names the app or the shell relies on: a project may not replace them. */
const RESERVED_NAMES = new Set(['PATH', 'HOME', 'SHELL', 'USER', 'LOGNAME', 'PWD', 'OLDPWD', 'TMPDIR', 'TEMP', 'TMP', 'USERPROFILE', 'SYSTEMROOT', 'COMSPEC']);
/** Prefixes of the app's own variables and of the model connection's credentials. */
const RESERVED_PREFIXES = ['NEXGILE_', 'ANTHROPIC_', 'CLAUDE_'];

/** Why a variable name can't be used, or null when it can. */
export function projectEnvNameProblem(name: string): 'empty' | 'invalid' | 'reserved' | null {
  const trimmed = name.trim();
  if (!trimmed) return 'empty';
  if (trimmed.length > MAX_NAME_LENGTH || !PROJECT_ENV_NAME_PATTERN.test(trimmed)) return 'invalid';
  const upper = trimmed.toUpperCase();
  if (RESERVED_NAMES.has(upper) || RESERVED_PREFIXES.some(p => upper.startsWith(p))) return 'reserved';
  return null;
}

/** Throws a readable error when a variable name can't be used. */
export function assertProjectEnvName(name: string): string {
  const trimmed = name.trim();
  switch (projectEnvNameProblem(trimmed)) {
    case 'empty': throw new Error('A variable needs a name');
    case 'invalid': throw new Error(`"${trimmed}" is not a valid variable name: use letters, digits and _, not starting with a digit`);
    case 'reserved': throw new Error(`${trimmed} is used by the app and can't be set by a project`);
  }
  return trimmed;
}

function sameName(a: string, b: string): boolean {
  return a.toUpperCase() === b.toUpperCase();
}

/**
 * Check and tidy what the Environment form saves. Names are checked and must be unique
 * among the variables and the project's secrets (`secretNames`); commands are trimmed
 * (empty ones dropped); the base port must be 1–65535.
 */
export function normalizeProjectEnvironment(input: ProjectEnvironmentInput, secretNames: readonly string[] = []): ProjectEnvironment {
  if (!input || typeof input !== 'object') throw new Error('Environment is missing');
  const variables: ProjectEnvVariable[] = [];
  for (const entry of input.variables ?? []) {
    if (!entry || typeof entry !== 'object') throw new Error('Invalid variable');
    const name = assertProjectEnvName(String(entry.name ?? ''));
    const value = typeof entry.value === 'string' ? entry.value : String(entry.value ?? '');
    if (value.length > MAX_VALUE_LENGTH) throw new Error(`The value of ${name} is too long`);
    if (variables.some(v => sameName(v.name, name))) throw new Error(`${name} is listed twice`);
    if (secretNames.some(s => sameName(s, name))) throw new Error(`${name} is already a secret of this workstream`);
    variables.push({ name, value });
  }
  if (variables.length + secretNames.length > MAX_PROJECT_ENV_ENTRIES) throw new Error(`A workstream can have at most ${MAX_PROJECT_ENV_ENTRIES} variables and secrets`);

  const command = (value: unknown, label: string): string | undefined => {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'string') throw new Error(`Invalid ${label}`);
    const trimmed = value.trim();
    if (trimmed.length > MAX_COMMAND_LENGTH) throw new Error(`The ${label} is too long`);
    return trimmed || undefined;
  };
  const setupCommand = command(input.setupCommand, 'setup command');
  const runCommand = command(input.runCommand, 'run command');

  let basePort: number | undefined;
  if (input.basePort !== undefined && input.basePort !== null && String(input.basePort) !== '') {
    const port = Number(input.basePort);
    if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('The base port must be a whole number from 1 to 65535');
    basePort = port;
  }

  return {
    ...(variables.length > 0 ? { variables } : {}),
    ...(secretNames.length > 0 ? { secretNames: [...secretNames] } : {}),
    ...(setupCommand ? { setupCommand } : {}),
    ...(runCommand ? { runCommand } : {}),
    ...(basePort !== undefined ? { basePort } : {}),
  };
}

/** The environment with a secret name added (or kept) — the value goes to the credential store. */
export function withSecretName(environment: ProjectEnvironment | undefined, name: string): ProjectEnvironment {
  const checked = assertProjectEnvName(name);
  const env = environment ?? {};
  if ((env.variables ?? []).some(v => sameName(v.name, checked))) throw new Error(`${checked} is already a variable of this workstream`);
  const names = (env.secretNames ?? []).filter(n => !sameName(n, checked));
  if ((env.variables?.length ?? 0) + names.length + 1 > MAX_PROJECT_ENV_ENTRIES) throw new Error(`A workstream can have at most ${MAX_PROJECT_ENV_ENTRIES} variables and secrets`);
  return { ...env, secretNames: [...names, checked].sort() };
}

/** The environment without a secret name. */
export function withoutSecretName(environment: ProjectEnvironment | undefined, name: string): ProjectEnvironment {
  const env = environment ?? {};
  const names = (env.secretNames ?? []).filter(n => !sameName(n, name));
  const { secretNames: _drop, ...rest } = env;
  return names.length > 0 ? { ...rest, secretNames: names } : rest;
}

// ============================================================
// Secrets (credential store)
// ============================================================

/** The part of the credential manager the secrets need (a fake in tests). */
export interface ProjectSecretStore {
  get(id: CredentialId): Promise<StoredCredential | null>;
  set(id: CredentialId, credential: StoredCredential): Promise<void>;
  delete(id: CredentialId): Promise<boolean>;
}

export function projectSecretsCredentialId(workspaceId: string, projectId: string): CredentialId {
  return { type: 'project_secrets', workspaceId, name: projectId };
}

/** Every secret value of a project, by name. Empty when none (or unreadable). */
export async function getProjectSecrets(store: ProjectSecretStore, workspaceId: string, projectId: string): Promise<Record<string, string>> {
  const stored = await store.get(projectSecretsCredentialId(workspaceId, projectId));
  if (!stored?.value) return {};
  try {
    const parsed = JSON.parse(stored.value) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch {
    return {};
  }
}

async function writeSecrets(store: ProjectSecretStore, workspaceId: string, projectId: string, secrets: Record<string, string>): Promise<void> {
  const id = projectSecretsCredentialId(workspaceId, projectId);
  if (Object.keys(secrets).length === 0) await store.delete(id);
  else await store.set(id, { value: JSON.stringify(secrets) });
}

/** Store (or replace) one secret value. */
export async function setProjectSecret(store: ProjectSecretStore, workspaceId: string, projectId: string, name: string, value: string): Promise<void> {
  const checked = assertProjectEnvName(name);
  if (typeof value !== 'string' || value.length === 0) throw new Error('A secret needs a value');
  if (value.length > MAX_VALUE_LENGTH) throw new Error(`The value of ${checked} is too long`);
  const secrets = await getProjectSecrets(store, workspaceId, projectId);
  for (const key of Object.keys(secrets)) if (sameName(key, checked)) delete secrets[key];
  secrets[checked] = value;
  await writeSecrets(store, workspaceId, projectId, secrets);
}

/** Remove one secret value. */
export async function deleteProjectSecret(store: ProjectSecretStore, workspaceId: string, projectId: string, name: string): Promise<void> {
  const secrets = await getProjectSecrets(store, workspaceId, projectId);
  let changed = false;
  for (const key of Object.keys(secrets)) {
    if (sameName(key, name)) { delete secrets[key]; changed = true; }
  }
  if (changed) await writeSecrets(store, workspaceId, projectId, secrets);
}

/** Remove every secret of a project (the project is deleted). */
export async function deleteAllProjectSecrets(store: ProjectSecretStore, workspaceId: string, projectId: string): Promise<void> {
  await store.delete(projectSecretsCredentialId(workspaceId, projectId));
}

// ============================================================
// What commands get
// ============================================================

/**
 * The variables a project's commands get: its variables and the secrets it names
 * (a stored value without a name in config.json is left out). Reserved names are
 * skipped, whatever the file says. Which of them are secret stands in `SECRET_ENV_NAMES_ENV`:
 * what starts a command takes that out and keeps their values out of its output.
 */
export function buildProjectEnv(config: Pick<ProjectConfig, 'environment'> | null | undefined, secrets: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  const environment = config?.environment;
  for (const variable of environment?.variables ?? []) {
    if (variable && typeof variable.name === 'string' && typeof variable.value === 'string' && projectEnvNameProblem(variable.name) === null) {
      env[variable.name] = variable.value;
    }
  }
  const secretNames: string[] = [];
  for (const name of environment?.secretNames ?? []) {
    if (typeof name !== 'string' || projectEnvNameProblem(name) !== null) continue;
    const key = Object.keys(secrets).find(k => sameName(k, name));
    if (key === undefined) continue;
    env[name] = secrets[key]!;
    secretNames.push(name);
  }
  if (secretNames.length > 0) env[SECRET_ENV_NAMES_ENV] = secretNames.join(',');
  return env;
}

/** The variables plus PORT (the base port) for the setup and run commands. */
export function projectRunEnv(config: Pick<ProjectConfig, 'environment'> | null | undefined, secrets: Record<string, string> = {}): Record<string, string> {
  const env = buildProjectEnv(config, secrets);
  const port = config?.environment?.basePort;
  if (port && !('PORT' in env)) env.PORT = String(port);
  return env;
}

/** Load a project's variables and secrets, for the agent's and the run's commands. */
export async function loadProjectEnv(
  store: ProjectSecretStore,
  workspaceId: string,
  config: Pick<ProjectConfig, 'id' | 'environment'>,
): Promise<Record<string, string>> {
  const needsSecrets = (config.environment?.secretNames?.length ?? 0) > 0;
  const secrets = needsSecrets ? await getProjectSecrets(store, workspaceId, config.id) : {};
  return buildProjectEnv(config, secrets);
}

// ============================================================
// The address a running app prints
// ============================================================

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g;
const URL_PATTERN = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]|[a-z0-9-]+\.local|\d{1,3}(?:\.\d{1,3}){3})(?::\d{2,5})?(?:\/[^\s"'<>)\]]*)?/gi;

/**
 * The address a dev server prints when it is ready ("Local: http://localhost:5173/"),
 * with 0.0.0.0 and [::] shown as localhost. The first local address wins; null when
 * there is none.
 */
export function findServerAddress(output: string): string | null {
  const text = output.replace(ANSI, '');
  const matches = text.match(URL_PATTERN);
  if (!matches || matches.length === 0) return null;
  const local = matches.find(m => /\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])/i.test(m)) ?? matches[0]!;
  return endAtWideMark(local).replace(/\/\/(0\.0\.0\.0|\[::\])/, '//localhost').replace(/[.,;:]+$/, '');
}

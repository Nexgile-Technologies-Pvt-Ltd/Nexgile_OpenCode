/**
 * Configuration profiles (PRV-03).
 *
 * An LLM connection is a configuration profile: besides the provider, sign-in and
 * models it stores the model settings a session on it starts with. Profiles can be
 * added (a copy of an existing one that uses the same sign-in), renamed and
 * deleted, but never the last one.
 *
 * Browser-safe: no Node imports, so the renderer validates names with the same
 * rules the server applies.
 */

import { costOfCall, factorOfPlace, type CallTokens, type LongInputRates, type LongInputTokens } from './list-prices.ts';
import type { TokenPrices } from './model-prices.ts';
import { normalizeThinkingLevel, type ThinkingLevel } from '../agent/thinking-levels.ts';

/** Verbosity of the model's answers (OpenAI models). */
export type ProfileVerbosity = 'low' | 'medium' | 'high';

export const PROFILE_VERBOSITY_LEVELS: readonly ProfileVerbosity[] = ['low', 'medium', 'high'] as const;

/**
 * Model information the user enters for a model the app has no metadata for.
 * Prices are US dollars per million tokens.
 */
export interface ProfileCustomModelInfo {
  maxTokens?: number;
  contextWindow?: number;
  supportsImages?: boolean;
  supportsComputerUse?: boolean;
  supportsPromptCache?: boolean;
  inputPrice?: number;
  outputPrice?: number;
  cacheReadsPrice?: number;
  cacheWritesPrice?: number;
}

/**
 * Model settings a profile carries. Every field is optional: a missing field means
 * "use the app's usual behaviour", so connections saved before profiles existed
 * behave exactly as before.
 */
export interface ProfileModelSettings {
  /** Reasoning effort new sessions on this profile start with (the session picker can still change it). */
  reasoningEffort?: ThinkingLevel;
  verbosity?: ProfileVerbosity;
  /** Custom temperature (0–2). Missing = the provider's default. */
  temperature?: number;
  /** Seconds to wait between requests. Missing or 0 = no wait. */
  rateLimitSeconds?: number;
  /** Consecutive mistakes before the agent stops and asks. 0 = no limit. */
  consecutiveMistakeLimit?: number;
  customModelInfo?: ProfileCustomModelInfo;
}

export const PROFILE_TEMPERATURE_MAX = 2;

/** Custom prices of a profile, USD per million tokens (PRV-04). */
export interface ProfileModelPrices {
  input: number;
  output: number;
  cacheReads: number;
  cacheWrites: number;
  /** A contract's prices for the whole of a request that sends more than `inputTokensAbove` (`model-prices.ts`). */
  long?: LongInputRates[];
}

/**
 * The profile's custom prices, or undefined when it sets none (the provider's own
 * cost is used). A price left empty counts as 0, as in the reference.
 */
export function profileModelPrices(settings: ProfileModelSettings | undefined): ProfileModelPrices | undefined {
  const info = settings?.customModelInfo;
  if (!info) return undefined;
  const { inputPrice, outputPrice, cacheReadsPrice, cacheWritesPrice } = info;
  if ([inputPrice, outputPrice, cacheReadsPrice, cacheWritesPrice].every(price => price === undefined)) return undefined;
  return {
    input: inputPrice ?? 0,
    output: outputPrice ?? 0,
    cacheReads: cacheReadsPrice ?? 0,
    cacheWrites: cacheWritesPrice ?? 0,
  };
}

/**
 * The prices that replace what an engine says a model costs: the profile's own, or those of the organisation's contract with
 * the provider (CTL-1).
 */
export function modelPricesOf(
  connection: { modelSettings?: ProfileModelSettings; modelPrices?: Record<string, TokenPrices> } | null | undefined,
  model: string | undefined,
): ProfileModelPrices | undefined {
  const own = profileModelPrices(connection?.modelSettings);
  if (own) return own;
  const contract = model ? connection?.modelPrices?.[model.replace(/^pi\//, '')] : undefined;
  return contract && { input: contract.input, output: contract.output, cacheReads: contract.cacheRead, cacheWrites: contract.cacheWrite, ...(contract.tiers ? { long: contract.tiers } : {}) };
}

/**
 * How many times as much a connection's requests cost as the Claude engine says: it counts at Anthropic's own list, and Google
 * asks a tenth more for a request that stays in a region. The Pi engine is told the place, and counts with it.
 */
export function claudeCostFactor(connection: { vertex?: { family: string; region: string } } | null | undefined): number {
  const vertex = connection?.vertex;
  return vertex?.family === 'claude' ? factorOfPlace('google-vertex', 'claude', vertex.region?.trim()) : 1;
}

/**
 * The cost in USD of the tokens a turn was billed for, at the profile's prices. `long`: the part of them that belongs to
 * requests so long that the provider asks other prices for the whole of them.
 */
export function priceBilledTokens(tokens: CallTokens, prices: ProfileModelPrices, long: readonly LongInputTokens[] = []): number {
  const usual = { input: prices.input, output: prices.output, cacheRead: prices.cacheReads, cacheWrite: prices.cacheWrites };
  const beyond = (part: LongInputTokens): number => {
    const tier = prices.long?.find(one => one.inputTokensAbove === part.inputTokensAbove);
    return tier ? costOfCall({ ...tier }, part) - costOfCall(usual, part) : 0;
  };
  return long.reduce((usd, part) => usd + beyond(part), costOfCall(usual, tokens));
}

/** The cost in USD of one request at the profile's prices. */
export function priceOneRequest(tokens: CallTokens, prices: ProfileModelPrices): number {
  return costOfCall({ input: prices.input, output: prices.output, cacheRead: prices.cacheReads, cacheWrite: prices.cacheWrites, ...(prices.long ? { tiers: prices.long } : {}) }, tokens);
}

const NUMBER_FIELDS = ['maxTokens', 'contextWindow', 'inputPrice', 'outputPrice', 'cacheReadsPrice', 'cacheWritesPrice'] as const;
const INTEGER_FIELDS = new Set<string>(['maxTokens', 'contextWindow']);
const BOOLEAN_FIELDS = ['supportsImages', 'supportsComputerUse', 'supportsPromptCache'] as const;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function normalizeCustomModelInfo(input: unknown): ProfileCustomModelInfo | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const source = input as Record<string, unknown>;
  const info: Record<string, number | boolean> = {};
  for (const key of NUMBER_FIELDS) {
    const value = source[key];
    if (!isFiniteNumber(value) || value < 0) continue;
    if (INTEGER_FIELDS.has(key) && (!Number.isInteger(value) || value <= 0)) continue;
    info[key] = value;
  }
  for (const key of BOOLEAN_FIELDS) {
    if (typeof source[key] === 'boolean') info[key] = source[key] as boolean;
  }
  return Object.keys(info).length > 0 ? info as ProfileCustomModelInfo : undefined;
}

/**
 * Keep only valid model settings. Returns undefined when nothing valid is left, so a
 * profile without settings is stored without the key (old config files stay byte-identical).
 */
export function normalizeProfileModelSettings(input: unknown): ProfileModelSettings | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const source = input as Record<string, unknown>;
  const settings: ProfileModelSettings = {};

  const effort = typeof source.reasoningEffort === 'string' ? normalizeThinkingLevel(source.reasoningEffort) : undefined;
  if (effort) settings.reasoningEffort = effort;

  if (typeof source.verbosity === 'string' && (PROFILE_VERBOSITY_LEVELS as readonly string[]).includes(source.verbosity)) {
    settings.verbosity = source.verbosity as ProfileVerbosity;
  }

  if (isFiniteNumber(source.temperature) && source.temperature >= 0 && source.temperature <= PROFILE_TEMPERATURE_MAX) {
    settings.temperature = source.temperature;
  }

  if (isFiniteNumber(source.rateLimitSeconds) && source.rateLimitSeconds >= 0) {
    settings.rateLimitSeconds = source.rateLimitSeconds;
  }

  if (isFiniteNumber(source.consecutiveMistakeLimit) && Number.isInteger(source.consecutiveMistakeLimit) && source.consecutiveMistakeLimit >= 0) {
    settings.consecutiveMistakeLimit = source.consecutiveMistakeLimit;
  }

  const customModelInfo = normalizeCustomModelInfo(source.customModelInfo);
  if (customModelInfo) settings.customModelInfo = customModelInfo;

  return Object.keys(settings).length > 0 ? settings : undefined;
}

/** The reasoning effort a new session on this profile starts with, if the profile sets one. */
export function getProfileReasoningEffort(
  profile: { modelSettings?: ProfileModelSettings } | null | undefined,
): ThinkingLevel | undefined {
  const value = profile?.modelSettings?.reasoningEffort;
  return value ? normalizeThinkingLevel(value) : undefined;
}

/**
 * Thinking level a new session starts with: the caller's choice, else the
 * profile's reasoning effort, else the workspace default, else the app default.
 */
export function resolveNewSessionThinkingLevel(args: {
  requested?: unknown;
  profile?: { modelSettings?: ProfileModelSettings } | null;
  workspaceDefault?: unknown;
  appDefault: ThinkingLevel;
}): ThinkingLevel {
  return normalizeThinkingLevel(args.requested)
    ?? getProfileReasoningEffort(args.profile)
    ?? normalizeThinkingLevel(args.workspaceDefault)
    ?? args.appDefault;
}

// ============================================================
// Add / rename / delete rules
// ============================================================

/** Why a profile operation was refused. The renderer shows `settings.ai.profiles.<code>`. */
export type ProfileErrorCode = 'nameEmpty' | 'nameExists' | 'cannotDeleteOnlyProfile' | 'profileNotFound';

/** English wording (the reference's), used for server-side errors and logs. */
export const PROFILE_ERROR_MESSAGES: Record<ProfileErrorCode, string> = {
  nameEmpty: 'Name cannot be empty',
  nameExists: 'A profile with this name already exists',
  cannotDeleteOnlyProfile: "This is the only connection, so it can't be deleted. Add another one first.",
  profileNotFound: 'Profile not found',
};

export class ProfileError extends Error {
  constructor(readonly code: ProfileErrorCode) {
    super(PROFILE_ERROR_MESSAGES[code]);
    this.name = 'ProfileError';
  }
}

export function isProfileErrorCode(value: unknown): value is ProfileErrorCode {
  return typeof value === 'string' && value in PROFILE_ERROR_MESSAGES;
}

/**
 * Check a profile name: it must not be empty and no other profile may have it
 * (compared without case and surrounding spaces). `ownSlug` is the profile being
 * renamed, which may keep its own name.
 */
export function validateProfileName(
  name: string,
  profiles: ReadonlyArray<{ slug: string; name: string }>,
  ownSlug?: string,
): ProfileErrorCode | null {
  const trimmed = name.trim();
  if (!trimmed) return 'nameEmpty';
  const key = trimmed.toLocaleLowerCase();
  const clash = profiles.some(p => p.slug !== ownSlug && p.name.trim().toLocaleLowerCase() === key);
  return clash ? 'nameExists' : null;
}

/** A profile can be deleted only while another one remains. */
export function canDeleteProfile(profiles: ReadonlyArray<unknown>): boolean {
  return profiles.length > 1;
}

/** Slug for a new profile, unique among `existingSlugs`. */
export function uniqueProfileSlug(name: string, existingSlugs: ReadonlySet<string>): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50) || 'profile';
  if (!existingSlugs.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!existingSlugs.has(candidate)) return candidate;
  }
}

// ============================================================
// Model Settings form (PRV-04)
// ============================================================

/** What the Model Settings dialog edits: text fields as typed, switches as booleans. */
export interface ProfileModelSettingsForm {
  verbosity: ProfileVerbosity | '';
  useCustomTemperature: boolean;
  temperature: string;
  rateLimitSeconds: string;
  consecutiveMistakeLimit: string;
  maxTokens: string;
  contextWindow: string;
  supportsImages: boolean | null;
  supportsComputerUse: boolean | null;
  supportsPromptCache: boolean | null;
  inputPrice: string;
  outputPrice: string;
  cacheReadsPrice: string;
  cacheWritesPrice: string;
}

/**
 * The sizes a model's own numbers may have, the same as for an organisation's shared connections
 * (AI_MODEL_CONTEXT_MIN and its neighbours in packages/platform-client/src/schemas/ai-settings.ts).
 * An agent's instructions alone fill a smaller context window: the model would answer with one token.
 */
export const PROFILE_CONTEXT_WINDOW_MIN = 4_096;
export const PROFILE_MAX_TOKENS_MIN = 256;
export const PROFILE_TOKENS_MAX = 100_000_000;

/** What a number field takes: a number or a whole number of 0 or more, or a whole number of tokens within `min` and `max`. */
export type ProfileFormNumberKind = 'number' | 'whole' | 'tokens';

/** Form field whose value is not a usable number, and what it takes. */
export type ProfileModelSettingsFormError = { field: keyof ProfileModelSettingsForm } & (
  | { needs: 'number' | 'whole' }
  | { needs: 'tokens'; min: number; max: number }
);

function formText(value: number | undefined): string {
  return value === undefined ? '' : String(value);
}

/** The form for a profile's current settings. */
export function profileModelSettingsForm(settings: ProfileModelSettings | undefined): ProfileModelSettingsForm {
  const info = settings?.customModelInfo;
  return {
    verbosity: settings?.verbosity ?? '',
    useCustomTemperature: settings?.temperature !== undefined,
    temperature: formText(settings?.temperature ?? 0),
    rateLimitSeconds: formText(settings?.rateLimitSeconds),
    consecutiveMistakeLimit: formText(settings?.consecutiveMistakeLimit),
    maxTokens: formText(info?.maxTokens),
    contextWindow: formText(info?.contextWindow),
    supportsImages: info?.supportsImages ?? null,
    supportsComputerUse: info?.supportsComputerUse ?? null,
    supportsPromptCache: info?.supportsPromptCache ?? null,
    inputPrice: formText(info?.inputPrice),
    outputPrice: formText(info?.outputPrice),
    cacheReadsPrice: formText(info?.cacheReadsPrice),
    cacheWritesPrice: formText(info?.cacheWritesPrice),
  };
}

/** Empty text = unset; anything else must be a number of this kind, from `min` to `max`. */
function parseFormNumber(text: string, needs: ProfileFormNumberKind, min = 0, max = Infinity): number | undefined | null {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < min || value > max) return null;
  if (needs !== 'number' && !Number.isInteger(value)) return null;
  return value;
}

/**
 * The model settings the form describes, keeping the profile's reasoning effort
 * (set from its own menu). Returns the first field that does not hold a usable
 * number instead.
 */
export function profileModelSettingsFromForm(
  form: ProfileModelSettingsForm,
  reasoningEffort: ThinkingLevel | undefined,
): { ok: true; settings: ProfileModelSettings | undefined } | { ok: false; error: ProfileModelSettingsFormError } {
  const fields: Array<{ field: keyof ProfileModelSettingsForm; needs: ProfileFormNumberKind; text: string; min?: number; max?: number }> = [
    { field: 'temperature', needs: 'number', text: form.useCustomTemperature ? form.temperature || '0' : '', max: PROFILE_TEMPERATURE_MAX },
    { field: 'rateLimitSeconds', needs: 'number', text: form.rateLimitSeconds },
    { field: 'consecutiveMistakeLimit', needs: 'whole', text: form.consecutiveMistakeLimit },
    { field: 'maxTokens', needs: 'tokens', text: form.maxTokens, min: PROFILE_MAX_TOKENS_MIN, max: PROFILE_TOKENS_MAX },
    { field: 'contextWindow', needs: 'tokens', text: form.contextWindow, min: PROFILE_CONTEXT_WINDOW_MIN, max: PROFILE_TOKENS_MAX },
    { field: 'inputPrice', needs: 'number', text: form.inputPrice },
    { field: 'outputPrice', needs: 'number', text: form.outputPrice },
    { field: 'cacheReadsPrice', needs: 'number', text: form.cacheReadsPrice },
    { field: 'cacheWritesPrice', needs: 'number', text: form.cacheWritesPrice },
  ];
  const value: Partial<Record<keyof ProfileModelSettingsForm, number>> = {};
  for (const { field, needs, text, min, max } of fields) {
    const number = parseFormNumber(text, needs, min, max);
    if (number === null) return { ok: false, error: needs === 'tokens' ? { field, needs, min: min ?? 0, max: max ?? PROFILE_TOKENS_MAX } : { field, needs } };
    value[field] = number;
  }
  const raw = {
    reasoningEffort,
    verbosity: form.verbosity || undefined,
    temperature: value.temperature,
    rateLimitSeconds: value.rateLimitSeconds,
    consecutiveMistakeLimit: value.consecutiveMistakeLimit,
    customModelInfo: {
      maxTokens: value.maxTokens,
      contextWindow: value.contextWindow,
      supportsImages: form.supportsImages ?? undefined,
      supportsComputerUse: form.supportsComputerUse ?? undefined,
      supportsPromptCache: form.supportsPromptCache ?? undefined,
      inputPrice: value.inputPrice,
      outputPrice: value.outputPrice,
      cacheReadsPrice: value.cacheReadsPrice,
      cacheWritesPrice: value.cacheWritesPrice,
    },
  };
  return { ok: true, settings: normalizeProfileModelSettings(raw) };
}

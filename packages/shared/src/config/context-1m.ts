/**
 * The 1M context window as its own model picker entry (COW-04).
 *
 * A model that runs with a 1M context window on a connection is offered twice: the plain
 * entry (the model's standard window) and a second entry, `<model>[1m]`, shown under the
 * same name with "1M context window" beneath it. The session keeps the entry's id, and the
 * Claude backend sends 1M requests only for the `[1m]` entry (the Claude Agent SDK reads the
 * suffix; the plain entry runs with 1M turned off).
 *
 * Where the entry is offered:
 * - Claude connections (Anthropic API key, Claude Pro/Max) for the models with a 1M window,
 *   when Settings → AI → "Extended Context (1M)" is on (the 1M beta needs Anthropic Tier 4+
 *   for API keys, issue #567);
 * - Claude on Vertex AI for the models Vertex offers 1M on, when the connection's
 *   "Enable 1M context window (Beta)" is on.
 *
 * Not on Microsoft Foundry (deployment names) or the Pi backend (Amazon Bedrock keeps its own
 * connection switch, PRV-02).
 *
 * Renderer-safe: no Node.js imports.
 */

import { getModelById, type ModelDefinition } from './models.ts';
import { VERTEX_1M_CONTEXT_MODEL_IDS, type VertexConnectionConfig } from './provider-catalog.ts';

/** The suffix of a model id that asks for the 1M context window (the Claude Agent SDK's own). */
export const CONTEXT_1M_SUFFIX = '[1m]';

/** The window the `[1m]` entry runs with. */
export const CONTEXT_1M_TOKENS = 1_000_000;

/** Whether a model id is a picker's 1M entry. */
export function isContext1MModelId(modelId: string | null | undefined): boolean {
  return typeof modelId === 'string' && modelId.endsWith(CONTEXT_1M_SUFFIX);
}

/** The model id without the 1M entry's suffix. */
export function withoutContext1M(modelId: string): string {
  return isContext1MModelId(modelId) ? modelId.slice(0, -CONTEXT_1M_SUFFIX.length) : modelId;
}

/** The 1M entry's id for a model. */
export function context1MModelId(modelId: string): string {
  return `${withoutContext1M(modelId)}${CONTEXT_1M_SUFFIX}`;
}

/** The parts of a connection that decide whether its models get a 1M entry. */
export interface Context1MConnection {
  providerType: string;
  vertex?: VertexConnectionConfig | null;
  /** Claude on Microsoft Foundry (COW-03): deployments, no 1M entry. */
  foundry?: unknown;
}

/**
 * Whether a connection offers the 1M entry for a model. `extendedContext` is the app's
 * "Extended Context (1M)" setting; Claude on Vertex AI has its own connection setting.
 */
export function offersContext1M(
  connection: Context1MConnection | null | undefined,
  modelId: string | null | undefined,
  extendedContext: boolean,
): boolean {
  if (!connection || !modelId || connection.providerType !== 'anthropic' || connection.foundry) return false;
  const base = withoutContext1M(modelId);
  const vertex = connection.vertex;
  if (vertex) {
    return vertex.family === 'claude' && vertex.enable1MContext === true && VERTEX_1M_CONTEXT_MODEL_IDS.includes(base);
  }
  return extendedContext && getModelById(base)?.contextWindow === CONTEXT_1M_TOKENS;
}

/**
 * A model list with each model's 1M entry right after it, where the connection offers one.
 * A string entry's 1M entry carries the model's registry name; the description key is
 * `chat.modelPicker.context1M` ("1M context window").
 */
export function withContext1MEntries<T extends string | ModelDefinition>(
  models: readonly T[],
  connection: Context1MConnection | null | undefined,
  extendedContext: boolean,
): Array<T | ModelDefinition> {
  const out: Array<T | ModelDefinition> = [];
  const ids = new Set(models.map(m => (typeof m === 'string' ? m : m.id)));
  for (const model of models) {
    out.push(model);
    const id = typeof model === 'string' ? model : model.id;
    if (isContext1MModelId(id) || ids.has(context1MModelId(id)) || !offersContext1M(connection, id, extendedContext)) continue;
    const base: ModelDefinition = typeof model === 'string'
      ? (getModelById(id) ?? { id, name: id, shortName: id, description: '', provider: 'anthropic', contextWindow: CONTEXT_1M_TOKENS })
      : model;
    out.push({
      ...base,
      id: context1MModelId(id),
      // String entries show the model's short name in the pickers: keep it for the 1M entry
      name: typeof model === 'string' ? (base.shortName ?? base.name) : base.name,
      contextWindow: CONTEXT_1M_TOKENS,
      descriptionKey: 'chat.modelPicker.context1M',
    } as ModelDefinition);
  }
  return out;
}

/** The Claude Code CLI's switch that turns the 1M context window off. */
export const DISABLE_1M_CONTEXT_ENV = 'CLAUDE_CODE_DISABLE_1M_CONTEXT';

/**
 * The Claude Agent SDK subprocess env for a model: the 1M entry leaves 1M on, every other
 * model runs with it off (the CLI would otherwise run first-party Opus with 1M by itself).
 */
export function applyContext1MEnv(env: Record<string, string | undefined> | undefined, model: string): Record<string, string | undefined> {
  const next = { ...(env ?? {}) };
  if (isContext1MModelId(model)) delete next[DISABLE_1M_CONTEXT_ENV];
  else next[DISABLE_1M_CONTEXT_ENV] = '1';
  return next;
}

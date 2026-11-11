/**
 * Output panel log channels (Kiro's "Output" panel: one channel per log source).
 *
 * - `mcp`: MCP server logs — connection lifecycle from the client pool, failed
 *   tool calls, and every line a local (stdio) server writes to stderr.
 * - `hooks`: hook and automation runs — each prompt, webhook and script run of
 *   automations.json, and the agent hooks of `.nexgile/hooks/`.
 */
export const OUTPUT_LOG_CHANNELS = ['mcp', 'hooks'] as const;

export type OutputLogChannel = (typeof OUTPUT_LOG_CHANNELS)[number];

export type OutputLogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface OutputLogEntry {
  /** Monotonic id within this process (stable key for the UI). */
  seq: number;
  /** Epoch ms. */
  ts: number;
  channel: OutputLogChannel;
  level: OutputLogLevel;
  /** What wrote the line: an MCP source slug, a hook or automation name/id. */
  source: string;
  message: string;
}

/** What callers pass to appendOutputLog (seq and ts are filled in). */
export interface OutputLogInput {
  channel: OutputLogChannel;
  level?: OutputLogLevel;
  source: string;
  message: string;
  /** Override the timestamp (tests, replay). */
  ts?: number;
}

export function isOutputLogChannel(value: unknown): value is OutputLogChannel {
  return typeof value === 'string' && (OUTPUT_LOG_CHANNELS as readonly string[]).includes(value);
}

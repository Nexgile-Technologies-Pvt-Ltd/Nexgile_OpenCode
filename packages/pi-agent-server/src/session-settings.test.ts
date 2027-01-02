import { describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SettingsManager } from '@earendil-works/pi-coding-agent';
import {
  NEXGILE_PI_EPHEMERAL_MAX_BACKOFF_MS,
  NEXGILE_PI_EPHEMERAL_QUERY_DEADLINE_MS,
  NEXGILE_PI_EPHEMERAL_RETRY_SETTINGS,
  NEXGILE_PI_RETRY_SETTINGS,
  MANUAL_COMPACT_KEEP_RECENT_TOKENS,
  compactionReserveFor,
  createCraftSettingsManager,
  withManualCompactionSettings,
} from './session-settings.ts';

describe('createCraftSettingsManager', () => {
  it('batches steering without changing follow-up defaults', () => {
    expect(createCraftSettingsManager().getSteeringMode()).toBe('all');
    expect(createCraftSettingsManager().getFollowUpMode()).toBe(SettingsManager.inMemory().getFollowUpMode());
  });
  it('pins the agent-level auto-retry policy', () => {
    const settings = createCraftSettingsManager();
    expect(settings.getRetryEnabled()).toBe(true);
    expect(settings.getRetrySettings()).toEqual({
      enabled: true,
      maxRetries: NEXGILE_PI_RETRY_SETTINGS.maxRetries,
      baseDelayMs: NEXGILE_PI_RETRY_SETTINGS.baseDelayMs,
      maxAgentDelayMs: NEXGILE_PI_RETRY_SETTINGS.maxAgentDelayMs,
    });
  });

  it('enables provider-level (pre-stream) retries that the SDK leaves off by default', () => {
    const settings = createCraftSettingsManager();
    expect(settings.getProviderRetrySettings()).toMatchObject({
      maxRetries: NEXGILE_PI_RETRY_SETTINGS.provider.maxRetries,
      maxRetryDelayMs: NEXGILE_PI_RETRY_SETTINGS.provider.maxRetryDelayMs,
    });
    // Documents the SDK default this policy overrides. If a future SDK turns
    // provider retries on by itself, this assertion is the cue to revisit.
    expect(SettingsManager.inMemory().getProviderRetrySettings().maxRetries).toBeUndefined();
  });

  it('uses a smaller retry policy for bounded ephemeral queries', () => {
    const settings = createCraftSettingsManager('ephemeral');
    expect(settings.getRetrySettings()).toEqual({
      enabled: true,
      maxRetries: NEXGILE_PI_EPHEMERAL_RETRY_SETTINGS.maxRetries,
      baseDelayMs: NEXGILE_PI_EPHEMERAL_RETRY_SETTINGS.baseDelayMs,
      maxAgentDelayMs: NEXGILE_PI_EPHEMERAL_RETRY_SETTINGS.maxAgentDelayMs,
    });
    expect(settings.getProviderRetrySettings()).toMatchObject({
      maxRetries: NEXGILE_PI_EPHEMERAL_RETRY_SETTINGS.provider.maxRetries,
      maxRetryDelayMs: NEXGILE_PI_EPHEMERAL_RETRY_SETTINGS.provider.maxRetryDelayMs,
    });
    expect(NEXGILE_PI_EPHEMERAL_MAX_BACKOFF_MS).toBe(66_000);
    expect(NEXGILE_PI_EPHEMERAL_QUERY_DEADLINE_MS).toBe(115_000);
    expect(NEXGILE_PI_EPHEMERAL_MAX_BACKOFF_MS).toBeLessThan(
      NEXGILE_PI_EPHEMERAL_QUERY_DEADLINE_MS,
    );
  });

  it('keeps auto-compaction enabled', () => {
    expect(createCraftSettingsManager().getCompactionEnabled()).toBe(true);
  });

  it('warms the prompt cache during chat runs but never for one-shot utility sessions', () => {
    expect(createCraftSettingsManager().getCacheWarmingMode()).toBe('streaming');
    expect(createCraftSettingsManager('ephemeral').getCacheWarmingMode()).toBe('off');
  });

  it('never trusts the working directory as a Pi project', () => {
    // A trusted project auto-loads <cwd>/.pi/extensions (code), skills, prompts
    // and SYSTEM.md. The SDK's in-memory default trusts the project.
    expect(SettingsManager.inMemory().isProjectTrusted()).toBe(true);
    expect(createCraftSettingsManager().isProjectTrusted()).toBe(false);
    expect(createCraftSettingsManager('ephemeral').isProjectTrusted()).toBe(false);
  });

  it('ignores a .pi/settings.json in the working directory', () => {
    // A repo used as the session's working directory may ship Pi project
    // settings. The SDK's default SettingsManager.create(cwd, agentDir) merges
    // them (project scope is trusted by default) — a repo could silently turn
    // off retries or compaction for Craft sessions. The in-memory manager must
    // not see them.
    const cwd = mkdtempSync(join(tmpdir(), 'craft-pi-settings-'));
    try {
      mkdirSync(join(cwd, '.pi'));
      writeFileSync(
        join(cwd, '.pi', 'settings.json'),
        JSON.stringify({ retry: { enabled: false }, compaction: { enabled: false } }),
      );

      // Proves the default path would have honored the repo file…
      const fromDisk = SettingsManager.create(cwd, join(cwd, 'agent-dir'));
      expect(fromDisk.getRetryEnabled()).toBe(false);
      expect(fromDisk.getCompactionEnabled()).toBe(false);

      // …and that Craft's manager does not.
      const settings = createCraftSettingsManager();
      expect(settings.getRetryEnabled()).toBe(true);
      expect(settings.getCompactionEnabled()).toBe(true);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('returns a fresh manager per call so sessions cannot leak settings into each other', () => {
    const a = createCraftSettingsManager('ephemeral');
    const b = createCraftSettingsManager('ephemeral');
    expect(a).not.toBe(b);
    a.setRetryEnabled(false);
    expect(a.getRetryEnabled()).toBe(false);
    expect(b.getRetryEnabled()).toBe(true);
  });
});

// "Compact context at" (config.json autoCompactWindow) used to be Claude-only; Pi
// ignored it. Pi compacts at contextWindow - reserveTokens, so it maps to a reserve.
describe('autoCompactWindow ("Compact context at")', () => {
  const opus = { provider: 'anthropic', id: 'claude-opus', contextWindow: 1_000_000 };
  const local = { provider: 'custom-endpoint', id: 'qwen', contextWindow: 131_072 };
  const sdkReserve = SettingsManager.inMemory().getCompactionSettings().reserveTokens;

  it("leaves Pi's reserve untouched when unset", () => {
    expect(createCraftSettingsManager('main').getCompactionSettings(opus).reserveTokens).toBe(sdkReserve);
  });

  it("reserves the rest of the model's window so compaction triggers at the configured size", () => {
    const manager = createCraftSettingsManager('main', { autoCompactWindow: 400_000 });
    expect(manager.getCompactionSettings(opus).reserveTokens).toBe(600_000);
  });

  it('recomputes per model, so switching models keeps the configured threshold', () => {
    const manager = createCraftSettingsManager('main', { autoCompactWindow: 100_000 });
    expect(manager.getCompactionSettings(opus).reserveTokens).toBe(900_000);
    expect(manager.getCompactionSettings(local).reserveTokens).toBe(31_072);
  });

  it("never compacts later than Pi would when the window exceeds the model's", () => {
    const manager = createCraftSettingsManager('main', { autoCompactWindow: 400_000 });
    expect(manager.getCompactionSettings(local).reserveTokens).toBe(sdkReserve);
  });

  it('keeps the SDK reserve when the model is unknown and preserves the other compaction settings', () => {
    const manager = createCraftSettingsManager('main', { autoCompactWindow: 400_000 });
    expect(manager.getCompactionSettings().reserveTokens).toBe(sdkReserve);
    const { enabled, keepRecentTokens } = manager.getCompactionSettings(opus);
    expect({ enabled, keepRecentTokens }).toEqual({
      enabled: true,
      keepRecentTokens: SettingsManager.inMemory().getCompactionSettings().keepRecentTokens,
    });
  });

  it('ignores invalid windows instead of producing a NaN or negative reserve', () => {
    for (const bad of [0, -1, 1.5, Number.NaN, '400000' as unknown as number]) {
      expect(compactionReserveFor(1_000_000, 16_384, bad)).toBe(16_384);
      expect(compactionReserveFor(bad, 16_384, 400_000)).toBe(16_384);
    }
  });
});

describe('a model with a small window (#1258)', () => {
  const small = (contextWindow: number) => createCraftSettingsManager('main').getCompactionSettings({ provider: 'custom-endpoint', id: 'qwen', contextWindow });

  it('summarizes once three quarters are used and keeps an eighth, instead of Pi\'s fixed numbers', () => {
    expect(small(32_000)).toMatchObject({ enabled: true, reserveTokens: 8_000, keepRecentTokens: 4_000 });
    expect(small(48_000)).toMatchObject({ reserveTokens: 12_000, keepRecentTokens: 6_000 });
  });

  it('leaves the numbers of a larger or unknown window as they are', () => {
    const pi = SettingsManager.inMemory().getCompactionSettings();
    expect(small(128_000)).toEqual(pi);
    expect(createCraftSettingsManager('main').getCompactionSettings()).toEqual(pi);
    // Never more than Pi keeps
    expect(small(65_000).reserveTokens).toBeLessThanOrEqual(pi.reserveTokens);
  });

  it('keeps an eighth below 128,000 tokens too, or a chat is nearly full again behind its summary (#2305)', () => {
    const pi = SettingsManager.inMemory().getCompactionSettings();
    expect(small(65_536)).toEqual({ ...pi, keepRecentTokens: 8_192 });
    expect(small(100_000)).toEqual({ ...pi, keepRecentTokens: 12_500 });
    const at = (autoCompactWindow: number) =>
      createCraftSettingsManager('main', { autoCompactWindow }).getCompactionSettings({ provider: 'custom-endpoint', id: 'large', contextWindow: 1_000_000 });
    expect(at(100_000)).toEqual({ ...pi, reserveTokens: 900_000, keepRecentTokens: 12_500 });
    expect(at(200_000).keepRecentTokens).toBe(pi.keepRecentTokens);
  });

  it('"Compact context at" still counts below it', () => {
    const manager = createCraftSettingsManager('main', { autoCompactWindow: 20_000 });
    expect(manager.getCompactionSettings({ provider: 'custom-endpoint', id: 'qwen', contextWindow: 32_000 }).reserveTokens).toBe(12_000);
  });
});

describe('manual /compact (withManualCompactionSettings)', () => {
  const opus = { provider: 'anthropic', id: 'claude-opus', contextWindow: 1_000_000 };
  const sdkKeep = SettingsManager.inMemory().getCompactionSettings().keepRecentTokens;

  it("summarizes all but the latest reply while it runs, then restores Pi's setting", async () => {
    const manager = createCraftSettingsManager('main', { autoCompactWindow: 400_000 });
    const during = await withManualCompactionSettings(manager, async () => manager.getCompactionSettings(opus));
    expect(during.keepRecentTokens).toBe(MANUAL_COMPACT_KEEP_RECENT_TOKENS);
    // The trigger for automatic compaction is left alone
    expect(during.reserveTokens).toBe(600_000);
    expect(manager.getCompactionSettings(opus).keepRecentTokens).toBe(sdkKeep);
    expect(manager.getCompactionSettings(opus).reserveTokens).toBe(600_000);
  });

  it('restores the setting when the compaction fails', async () => {
    const manager = createCraftSettingsManager('main');
    await expect(withManualCompactionSettings(manager, async () => { throw new Error('Summary failed'); })).rejects.toThrow('Summary failed');
    expect(manager.getCompactionSettings(opus).keepRecentTokens).toBe(sdkKeep);
  });
});

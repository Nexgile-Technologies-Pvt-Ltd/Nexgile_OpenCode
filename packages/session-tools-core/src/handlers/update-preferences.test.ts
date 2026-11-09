import { describe, it, expect } from 'bun:test';
import { handleUpdatePreferences, type UpdatePreferencesArgs } from './update-preferences.ts';
import type { SessionToolContext } from '../context.ts';

type WriteRecord = Record<string, unknown>;

function createCtx(): { ctx: SessionToolContext; writes: WriteRecord[] } {
  const writes: WriteRecord[] = [];
  const ctx = {
    updatePreferences: (updates: Record<string, unknown>) => {
      writes.push(updates);
    },
  } as unknown as SessionToolContext;
  return { ctx, writes };
}

describe('handleUpdatePreferences', () => {
  it('persists known fields (name, timezone)', async () => {
    const { ctx, writes } = createCtx();
    const result = await handleUpdatePreferences(ctx, { name: 'Alice', timezone: 'Europe/Budapest' });
    expect(writes).toHaveLength(1);
    expect(writes[0]).toEqual({ name: 'Alice', timezone: 'Europe/Budapest' });
    expect(result.content[0]?.text).toContain('name');
    expect(result.content[0]?.text).toContain('timezone');
  });

  it('merges city/region/country into a single location object', async () => {
    const { ctx, writes } = createCtx();
    await handleUpdatePreferences(ctx, { city: 'Budapest', country: 'Hungary' });
    expect(writes).toHaveLength(1);
    expect(writes[0]).toEqual({ location: { city: 'Budapest', country: 'Hungary' } });
  });

  it('ignores legacy `language` argument (not in the documented schema)', async () => {
    const { ctx, writes } = createCtx();
    await handleUpdatePreferences(ctx, { language: 'Hungarian' } as unknown as UpdatePreferencesArgs);
    expect(writes).toHaveLength(0);
  });

  it('ignores `uiLanguage` argument (internal field — not user-editable here)', async () => {
    const { ctx, writes } = createCtx();
    await handleUpdatePreferences(ctx, { uiLanguage: 'hu' } as unknown as UpdatePreferencesArgs);
    expect(writes).toHaveLength(0);
  });

  it('responds gracefully when no recognised fields are provided', async () => {
    const { ctx, writes } = createCtx();
    const result = await handleUpdatePreferences(ctx, {});
    expect(writes).toHaveLength(0);
    expect(result.content[0]?.text).toContain('No preferences were updated');
  });
});

describe('handleUpdatePreferences memory policy', () => {
  const learn = { mode: 'learn' as const, accountMemory: true, projectMemory: false, includeSensitive: false };

  it('rejects notes with sensitive topics when they are not allowed (CW-45)', async () => {
    const { ctx, writes } = createCtx();
    (ctx as { getMemoryPolicy?: () => unknown }).getMemoryPolicy = () => learn;
    const result = await handleUpdatePreferences(ctx, { notes: 'Is a practising Catholic' });
    expect(result.isError).toBe(true);
    expect(writes).toHaveLength(0);
  });

  it('saves them when "Include sensitive topics in memory" is on', async () => {
    const { ctx, writes } = createCtx();
    (ctx as { getMemoryPolicy?: () => unknown }).getMemoryPolicy = () => ({ ...learn, includeSensitive: true });
    const result = await handleUpdatePreferences(ctx, { notes: 'Is a practising Catholic' });
    expect(result.isError).toBeFalsy();
    expect(writes).toEqual([{ notes: 'Is a practising Catholic' }]);
  });

  it('refuses account writes in Use only or when the project does not use account memory', async () => {
    for (const policy of [{ ...learn, mode: 'read' as const }, { ...learn, accountMemory: false }]) {
      const { ctx, writes } = createCtx();
      (ctx as { getMemoryPolicy?: () => unknown }).getMemoryPolicy = () => policy;
      const result = await handleUpdatePreferences(ctx, { name: 'Alice' });
      expect(result.isError).toBe(true);
      expect(writes).toHaveLength(0);
    }
  });

  it('still lets the co-author switch through when memory is read-only', async () => {
    const { ctx, writes } = createCtx();
    (ctx as { getMemoryPolicy?: () => unknown }).getMemoryPolicy = () => ({ ...learn, mode: 'read' as const });
    const result = await handleUpdatePreferences(ctx, { includeCoAuthoredBy: false });
    expect(result.isError).toBeFalsy();
    expect(writes).toEqual([{ includeCoAuthoredBy: false }]);
  });
});

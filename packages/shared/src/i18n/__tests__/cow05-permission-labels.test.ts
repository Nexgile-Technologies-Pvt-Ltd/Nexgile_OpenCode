/**
 * COW-05 (issue #218): the permission control is called Permissions on every screen
 * (composer chip, `/` menu, Settings, skill info page, task editor). Since 2026-11-23 its levels
 * carry Claude Code's names (Manual, Edit automatically, Plan, Auto, Bypass permissions), which
 * cover Cowork's three (Manually approve, Automatically approve, Skip all approvals); the
 * internal ids (`safe`, `ask`, `accept-edits`, `guarded`, `allow-all`) keep the stored values of
 * before. NAM-01 covers the English wording; this checks every locale file.
 */
import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { PERMISSION_MODE_ORDER } from '../../agent/mode-types.ts';

const dir = join(import.meta.dir, '../locales');
const locales = Object.fromEntries(
  readdirSync(dir).filter(f => f.endsWith('.json')).map(f => [f.slice(0, -5), JSON.parse(readFileSync(join(dir, f), 'utf-8')) as Record<string, string>]),
);

/** The locale's word for "mode" used of a permission level ("Explore mode"). */
const LEVEL_AS_MODE: Record<string, RegExp> = {
  en: /\b(?:explore|ask to edit|guarded|execute)\s+mode\b/i,
  // Where the English text says no "mode", the translation says none either
  de: /modus\b/i,
  es: /\bmodo\b/i,
  fr: /\bmode\b/i,
  it: /\bmodalit[àa]\b/i,
  ja: /モード/,
  ko: /모드/,
  'pt-BR': /\bmodo\b/i,
  'zh-Hans': /模式/,
};

/** English strings about permission levels. */
const LEVEL_TOPIC = /Edit automatically|Bypass permissions|\bManual\b|[Pp]ermission/;

/** Screens that name permission levels. Supervised (a separate switch) is not a level. */
const PERMISSION_AREAS = ['mode.', 'settings.permissions.', 'chatInput.placeholder.', 'skillInfo.', 'slash.section.', 'tasks.permission', 'settings.workspace.mode', 'settings.workspace.default', 'shortcuts.action.cyclePermission'];

describe('COW-05: the control is Permissions, the levels keep their labels', () => {
  it("English: Permissions, and Claude Code's Manual / Edit automatically / Plan / Auto / Bypass permissions", () => {
    const en = locales.en!;
    expect(en['mode.permissionMode']).toBe('Permissions');
    expect([en['mode.askToEdit'], en['mode.acceptEdits'], en['mode.explore'], en['mode.guarded'], en['mode.execute']])
      .toEqual(['Manual', 'Edit automatically', 'Plan', 'Auto', 'Bypass permissions']);
    // The stored ids of before, plus Edit automatically
    expect([...PERMISSION_MODE_ORDER]).toEqual(['safe', 'ask', 'accept-edits', 'guarded', 'allow-all']);
  });

  for (const [lang, messages] of Object.entries(locales)) {
    it(`${lang}: one name for the control, and the level names shared by every screen`, () => {
      const permissions = messages['settings.permissions.title'];
      for (const key of ['mode.permissionMode', 'slash.section.permissions', 'skillInfo.permissionModes', 'tasks.permissionMode', 'settings.workspace.permissionsSection']) {
        expect(`${key}: ${messages[key]}`).toBe(`${key}: ${permissions}`);
      }
      // A level's id key and its name key say the same
      expect(messages['mode.safe']).toBe(messages['mode.explore']!);
      expect(messages['mode.allow-all']).toBe(messages['mode.execute']!);
      // The chip's short form of Manual
      expect(messages['mode.ask']).toBe(messages['mode.askToEditShort']!);
      expect(messages['mode.accept-edits']).toBe(messages['mode.acceptEdits']!);
      // The skill info page has no level names of its own any more ("Auto" was Execute)
      for (const key of ['skillInfo.auto', 'skillInfo.explore', 'skillInfo.askToEdit']) expect(messages[key]).toBeUndefined();
    });

    it(`${lang}: never calls a permission level a mode`, () => {
      const pattern = LEVEL_AS_MODE[lang];
      expect(pattern).toBeDefined();
      const en = locales.en!;
      const offenders = Object.entries(messages)
        .filter(([key]) => PERMISSION_AREAS.some(prefix => key.startsWith(prefix)))
        // Strings about permission levels: their English names one, or permissions, and never a mode
        .filter(([key]) => LEVEL_TOPIC.test(en[key] ?? '') && !/\bmodes?\b/i.test(en[key] ?? ''))
        .filter(([, value]) => pattern!.test(value))
        .map(([key, value]) => `${key}: ${value}`);
      expect(offenders).toEqual([]);
    });
  }
});

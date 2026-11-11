/**
 * COW-05 (issue #218): the permission control is called Permissions on every screen and in
 * every language (composer chip, `/` menu, Settings, skill info page, task editor), and its
 * four levels keep OpenCode's labels: Explore, Ask to Edit, Guarded, Execute. Cowork's
 * Manual / Auto / Skip are not adopted, and internal ids (`safe`, `ask`, `guarded`,
 * `allow-all`) do not change. NAM-01 covers the English wording; this checks every locale.
 */
import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { PERMISSION_MODE_ORDER } from '../../agent/mode-types.ts';

const dir = join(import.meta.dir, '../locales');
const locales = Object.fromEntries(
  readdirSync(dir).filter(f => f.endsWith('.json')).map(f => [f.slice(0, -5), JSON.parse(readFileSync(join(dir, f), 'utf-8')) as Record<string, string>]),
);

/** Each locale's word for "mode" used of a permission level ("Explore-Modus", "trybie Eksploruj", "执行模式"). */
const LEVEL_AS_MODE: Record<string, RegExp> = {
  en: /\b(?:explore|ask to edit|guarded|execute)\s+mode\b/i,
  de: /Modus/,
  es: /\bmodos?\b/i,
  hu: /\bmód(?:ban|ja|ot|ra|on)?\b/i,
  ja: /(?:探索|実行|確認|保護付き)モード/,
  pl: /\btryb/i,
  'zh-Hans': /(?:探索|执行|询问|受保护)模式|模式(?:下|中)/,
};

/** English strings about permission levels. */
const LEVEL_TOPIC = /Explore|Ask to Edit|Guarded|\bExecute\b|[Pp]ermission/;

/** Screens that name permission levels. Supervised (a separate switch) is not a level. */
const PERMISSION_AREAS = ['mode.', 'settings.permissions.', 'chatInput.placeholder.', 'skillInfo.', 'slash.section.', 'tasks.permission', 'settings.workspace.mode', 'settings.workspace.default', 'shortcuts.action.cyclePermission'];

describe('COW-05: the control is Permissions, the levels keep their labels', () => {
  it('English: Permissions, and Explore / Ask to Edit / Guarded / Execute', () => {
    const en = locales.en!;
    expect(en['mode.permissionMode']).toBe('Permissions');
    expect([en['mode.explore'], en['mode.askToEdit'], en['mode.guarded'], en['mode.execute']]).toEqual(['Explore', 'Ask to Edit', 'Guarded', 'Execute']);
    // Internal ids are unchanged
    expect([...PERMISSION_MODE_ORDER]).toEqual(['safe', 'ask', 'guarded', 'allow-all']);
    // Cowork's names are not adopted
    expect(Object.entries(en).filter(([key, value]) => key.startsWith('mode.') && /\b(?:Manual|Skip|Manually approve|Automatically approve)\b/.test(value))).toEqual([]);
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
      // The chip's short form of Ask to Edit
      expect(messages['mode.ask']).toBe(messages['mode.askToEditShort']!);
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

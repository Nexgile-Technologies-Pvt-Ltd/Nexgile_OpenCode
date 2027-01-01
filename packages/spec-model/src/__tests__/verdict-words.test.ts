import { describe, expect, test } from 'bun:test';
import { SPEC_LANGUAGES } from '../ears-languages.ts';
import { asksForName, columnOfHeading, expertKey, FILE_VERDICTS, surenessOfCell, VERDICT_COLUMNS, VERDICT_FILE_WORDS, VERDICT_SURENESS, verdictOfCell } from '../verdict-words.ts';

describe('the words of a table of verdicts (EAS-6)', () => {
  test.each([...SPEC_LANGUAGES])('%s: what goes out is understood when it comes back, in any language', (language) => {
    const w = VERDICT_FILE_WORDS[language];
    expect(FILE_VERDICTS.map((v) => verdictOfCell(w.verdicts[v]))).toEqual([...FILE_VERDICTS]);
    expect(VERDICT_SURENESS.map((s) => surenessOfCell(w.sure[s]))).toEqual([...VERDICT_SURENESS]);
    expect(VERDICT_COLUMNS.map((c) => columnOfHeading(w.columns[c]))).toEqual(VERDICT_COLUMNS.map((column) => ({ column, isOurs: true })));
    expect(asksForName(w.yourName)).toBe(true);
    // Excel: a comma ends an entry of a list, a list has at most 255 signs, the name of a sheet 31 and none of these
    for (const list of [Object.values(w.verdicts), Object.values(w.sure)]) {
      expect(list.join(',').length).toBeLessThan(255);
      for (const entry of list) expect(entry).not.toMatch(/[,"]/);
    }
    for (const name of [w.howSheet, w.sheet]) expect(name).toMatch(/^[^[\]:*?/\\]{1,31}$/);
    expect([w.listTitle.length <= 32, w.listText.length <= 255]).toEqual([true, true]);
    expect(w.steps).toHaveLength(5);
    expect(w.steps[0]).toContain(w.sheet);
  });

  test('one rule is one rule', () => {
    expect(SPEC_LANGUAGES.map((l) => VERDICT_FILE_WORDS[l].about(1, 'x').split(/[ ,]/).slice(0, 2).join(' '))).toEqual(['1 rule', '1 Regel', '1 règle']);
    expect(SPEC_LANGUAGES.map((l) => VERDICT_FILE_WORDS[l].about(2, 'x').split(/[ ,]/).slice(0, 2).join(' '))).toEqual(['2 rules', '2 Regeln', '2 règles']);
  });

  test('a cell is understood whole, or not at all', () => {
    const says = { right: ['ok', 'O.K.', ' RIGHT ', 'Stimmt!', 'oui', '✓'], nearly: ['almost', 'nicht ganz'], wrong: ['No', 'falsch', 'not right', 'Nicht richtig'], handbook: ['see handbook'], unknown: ['?', 'keine Ahnung', "I don't know", 'I don’t know'] } as const;
    for (const [verdict, cells] of Object.entries(says)) for (const cell of cells) expect([cell, verdictOfCell(cell)]).toEqual([cell, verdict as never]);
    for (const cell of ['', ' ', 'hmm', 'ok but not on Mondays', 'right?', 'right or wrong', 'not wrong', 'constructor', '__proto__', '=TRUE()', '1', 'x']) expect([cell, verdictOfCell(cell)]).toEqual([cell, null]);
    // as LibreOffice and Excel save "100%" that somebody typed into a cell of their own
    expect(['100%', '100.00 %', '100,00%', '100.00%', '100'].map(surenessOfCell)).toEqual(['sure', 'sure', 'sure', 'sure', 'sure']);
    expect(['80 %', '100.50 %', '1,00', '1000 %'].map(surenessOfCell)).toEqual([null, null, null, null]);
    expect([surenessOfCell('very sure'), surenessOfCell('ziemlich'), surenessOfCell('banana'), surenessOfCell('')]).toEqual(['sure', 'fairly', null, null]);
  });

  test('the same person by other capitals and spaces, another one by another letter', () => {
    expect(expertKey(' Kim  Berg ')).toBe(expertKey('kim berg'));
    expect(expertKey('Kim Berg')).not.toBe(expertKey('Kim Borg'));
    expect(expertKey('José')).not.toBe(expertKey('Jose'));
  });
});

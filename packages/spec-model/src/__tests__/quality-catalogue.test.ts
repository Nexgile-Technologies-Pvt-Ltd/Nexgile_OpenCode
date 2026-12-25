/**
 * SCP-5: the catalogue of quality targets: every sentence is a criterion the checks accept in each language, every
 * usual value has a source, the web shop's questions cover ISO/IEC 25010, and an organisation's entries are checked
 * and joined the same way.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runSpecChecks } from '../checks.ts';
import { EARS_LANGUAGES, SPEC_LANGUAGES, type SpecLanguage } from '../ears-languages.ts';
import { ISO_25010_CHARACTERISTICS, QUALITY_CATALOGUE, QUALITY_SYSTEM_NAMES, QUALITY_SYSTEMS, QUALITY_TOPICS, TOPICS_OF_ISO_25010, type QualityEntry } from '../quality-catalogue.ts';
import {
  exampleOfBlank,
  exampleSentence,
  fillQualitySentence,
  organisationCatalogue,
  QUALITY_ENTRY_LIMITS,
  qualityAnswerProblem,
  qualityEntryNamed,
  qualityEntryProblems,
  qualitySystemNamed,
  questionsFor,
  readQualityNumber,
  usualFor,
  writeQualityNumber,
  type QualityEntryChange,
} from '../quality-entries.ts';

const document = (text: string, language: SpecLanguage) => {
  const w = EARS_LANGUAGES[language];
  return `## ${w.headings.requirement.text} 1: Orders\n\n**${w.headings.userStory.text}** ${w.userStory.replace(/[<>]/g, '')}\n\n### ${w.headings.criteria.text}\n\n1. ${text}\n`;
};

describe('the catalogue', () => {
  test('has an id, a name, a question, a proof and a sentence in each language for every entry', () => {
    const ids = QUALITY_CATALOGUE.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const entry of QUALITY_CATALOGUE) {
      expect(entry.id).toMatch(/^[a-z][a-z0-9-]{1,40}$/);
      expect(entry.question.trim().endsWith('?')).toBe(true);
      expect(entry.proof.length).toBeGreaterThan(20);
      expect(entry.systems.length).toBeGreaterThan(0);
      for (const language of SPEC_LANGUAGES) {
        expect([entry.id, language, Boolean(entry.sentence[language]?.trim() && entry.name[language]?.trim())]).toEqual([entry.id, language, true]);
        // the same blanks in every language, or an answer would get lost in one of them
        const blanks = [...entry.sentence[language]!.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]!).filter((b) => b !== 'system');
        expect([entry.id, language, [...new Set(blanks)].sort()]).toEqual([entry.id, language, entry.blanks.map((b) => b.id).sort()]);
      }
    }
    for (const language of SPEC_LANGUAGES) expect(new Set(QUALITY_CATALOGUE.map((e) => e.name[language])).size).toBe(ids.length);
  });

  test('stays inside the limits an organisation has for its own', () => {
    const L = QUALITY_ENTRY_LIMITS;
    for (const e of QUALITY_CATALOGUE) {
      expect(e.question.length).toBeLessThanOrEqual(L.question);
      expect(e.proof.length).toBeLessThanOrEqual(L.proof);
      expect(e.usual.length).toBeLessThanOrEqual(L.usual);
      expect(e.blanks.length).toBeLessThanOrEqual(L.blanks);
      for (const s of Object.values(e.sentence)) expect(s.length).toBeLessThanOrEqual(L.sentence);
      for (const n of Object.values(e.name)) expect(n.length).toBeLessThanOrEqual(L.name);
      for (const u of e.usual) expect(u.text.length).toBeLessThanOrEqual(L.usualText);
    }
  });

  for (const language of SPEC_LANGUAGES) {
    test(`${language}: every sentence with its examples passes the grammar and the check for vague words, for each kind of system`, () => {
      for (const entry of QUALITY_CATALOGUE) {
        for (const system of entry.systems) {
          const text = exampleSentence(entry, language, system)!;
          expect(text).not.toMatch(/[{}<>]/);
          const about = runSpecChecks([{ kind: 'requirements', markdown: document(text, language) }], { language }).findings.filter((f) => f.criterionId || f.source === 'grammar');
          expect([entry.id, text, about.map((f) => f.message)]).toEqual([entry.id, text, []]);
        }
      }
    });
  }

  test('every entry passes the checks an organisation’s own entry goes through', () => {
    for (const entry of QUALITY_CATALOGUE) expect([entry.id, qualityEntryProblems(entry)]).toEqual([entry.id, []]);
  });

  test('no usual value stands without the page it is from and the day it was read', () => {
    let usual = 0;
    for (const entry of QUALITY_CATALOGUE) {
      for (const u of entry.usual) {
        usual++;
        expect([entry.id, u.text.trim() !== '', u.source.title.trim() !== '']).toEqual([entry.id, true, true]);
        expect(new URL(u.source.url).protocol).toBe('https:');
        expect(u.source.read).toMatch(/^20\d\d-\d\d-\d\d$/);
        for (const s of u.systems ?? []) expect(entry.systems).toContain(s);
      }
    }
    expect(usual).toBeGreaterThan(15);
    // and nothing that looks like one is hidden in another field
    for (const entry of QUALITY_CATALOGUE) expect(`${entry.question} ${entry.proof}`).not.toMatch(/\busual|normally|industry standard|best practice/i);
  });

  test('a best practice of AWS Well-Architected is named at the page of its pillar, where it is', () => {
    // the framework's own document has no page for a single best practice: that address answers "not found"
    for (const entry of QUALITY_CATALOGUE) {
      for (const u of entry.usual) expect([entry.id, /\/wellarchitected\/latest\/framework\/[a-z]+_/.test(u.source.url)]).toEqual([entry.id, false]);
    }
  });

  test('a web shop is asked about each of the nine characteristics of ISO/IEC 25010', () => {
    const topics = new Set(QUALITY_CATALOGUE.filter((e) => e.systems.includes('web_shop')).map((e) => e.topic));
    for (const characteristic of ISO_25010_CHARACTERISTICS) {
      expect([characteristic, TOPICS_OF_ISO_25010[characteristic].every((t) => topics.has(t))]).toEqual([characteristic, true]);
    }
    for (const t of Object.values(TOPICS_OF_ISO_25010).flat()) expect(QUALITY_TOPICS).toContain(t);
  });

  test("the guide's table says the same, and lists every source", () => {
    const guide = readFileSync(join(import.meta.dir, '../../../../docs/specs/quality-targets.md'), 'utf8');
    const words = JSON.parse(readFileSync(join(import.meta.dir, '../../../shared/src/i18n/locales/en.json'), 'utf8')) as Record<string, string>;
    const wordOf = (topic: string) => words[`specs.quality.topic.${topic.replace(/_(\w)/g, (_, c: string) => c.toUpperCase())}`];
    for (const [characteristic, topics] of Object.entries(TOPICS_OF_ISO_25010)) {
      const row = guide.split('\n').find((line) => line.toLowerCase().startsWith(`| ${characteristic} |`));
      expect([characteristic, row?.split('|')[2]?.trim()]).toEqual([characteristic, topics.map(wordOf).join(', ')]);
    }
    for (const url of new Set(QUALITY_CATALOGUE.flatMap((e) => e.usual.map((u) => u.source.url)))) expect(guide).toContain(url);
  });

  test('covers the topics of the story for each kind of system that has them', () => {
    const wanted = {
      web_shop: ['answer_time', 'load', 'growth', 'availability', 'recovery', 'security', 'privacy', 'accessibility', 'languages', 'devices', 'keeping', 'support', 'operation', 'cost'],
      internal_tool: ['answer_time', 'load', 'growth', 'availability', 'recovery', 'security', 'privacy', 'accessibility', 'languages', 'devices', 'keeping', 'support', 'operation', 'cost'],
      api: ['answer_time', 'load', 'growth', 'availability', 'recovery', 'security', 'privacy', 'keeping', 'support', 'operation', 'cost'],
      batch: ['answer_time', 'growth', 'recovery', 'security', 'privacy', 'keeping', 'support', 'operation', 'cost'],
      mobile_app: ['answer_time', 'load', 'growth', 'availability', 'recovery', 'security', 'privacy', 'accessibility', 'languages', 'devices', 'keeping', 'support', 'operation', 'cost'],
      data_platform: ['answer_time', 'load', 'growth', 'availability', 'recovery', 'security', 'privacy', 'devices', 'keeping', 'support', 'operation', 'cost'],
      machine_control: ['answer_time', 'availability', 'recovery', 'security', 'safety', 'support', 'operation'],
    } as const;
    for (const system of QUALITY_SYSTEMS) {
      const topics = new Set(QUALITY_CATALOGUE.filter((e) => e.systems.includes(system)).map((e) => e.topic));
      expect([system, wanted[system].filter((t) => !topics.has(t))]).toEqual([system, []]);
    }
  });
});

describe('filling a sentence', () => {
  const entry = QUALITY_CATALOGUE.find((e) => e.id === 'answer-time')!;
  const answers = { people: '1200000', action: 'search', share: '95', requests: 'searches', time: '800' };

  test('writes numbers the way the language does and names the system once', () => {
    expect(fillQualitySentence(entry, { language: 'en', answers, called: 'the shop' })!.text).toBe('WHEN 1,200,000 people search at the same time THEN THE shop SHALL answer 95 of 100 searches within 800 ms');
    expect(fillQualitySentence(entry, { language: 'de', answers: { ...answers, action: 'suchen', requests: 'Suchen', share: '99,5' }, called: 'der Shop' })!.text).toBe('WENN 1.200.000 Personen gleichzeitig suchen, MUSS der Shop 99,5 von 100 Suchen innerhalb von 800 ms beantworten');
    const availability = QUALITY_CATALOGUE.find((e) => e.id === 'availability')!;
    expect(fillQualitySentence(availability, { language: 'fr', answers: { share: '99.9' }, called: 'la boutique' })!.text).toBe('La boutique DOIT répondre pendant 99,9 % des minutes de chaque mois');
  });

  test('says what is wrong with each answer and shows what is still asked for', () => {
    const out = fillQualitySentence(entry, { language: 'en', answers: { ...answers, people: 'many', share: '101', time: '', action: 'a {b}' }, called: '' })!;
    expect(out.problems).toEqual({ people: 'not_a_number', share: 'too_large', time: 'empty', action: 'marks' });
    expect(out.text).toBe('WHEN <People at the same time> people <What they do> at the same time THEN THE <system> SHALL answer <Of 100 answers, how many have to be in time> of 100 searches within <Longest wait in milliseconds> ms');
  });

  test('a person’s text is text: `$&`, line breaks and a full stop at its end do not get into the sentence', () => {
    expect(fillQualitySentence(entry, { language: 'en', answers: { ...answers, action: 'pay $& \n twice.' }, called: 'shop' })!.text).toContain('people pay $& twice at the same time');
  });

  test('reads numbers as they are typed in each language', () => {
    expect(['1,200', '1200', '99.9', '1,2', '1.200.5', '-5', '1e3', '٥', ''].map((t) => readQualityNumber(t, 'en'))).toEqual([1200, 1200, 99.9, null, null, null, null, null, null]);
    expect(['1.200', '99,9', '99.9', '1.200,5', '1.20.0'].map((t) => readQualityNumber(t, 'de'))).toEqual([1200, 99.9, 99.9, 1200.5, null]);
    expect(['1 200', '1\u202f200,5', '99,9', '12 00'].map((t) => readQualityNumber(t, 'fr'))).toEqual([1200, 1200.5, 99.9, null]);
    expect([0.001, 9999, 10000, 1234567.5, 1e-7].map((n) => writeQualityNumber(n, 'en'))).toEqual(['0.001', '9999', '10,000', '1,234,567.5', '0.0000001']);
    for (const language of SPEC_LANGUAGES) for (const n of [0.5, 9999, 10000, 1234567.25]) expect(readQualityNumber(writeQualityNumber(n, language), language)).toBe(n);
  });

  test('takes a time of day, a number within its limits and a text of up to 200 characters', () => {
    const time = { id: 't', label: 'At', kind: 'time', example: '22:00' } as const;
    expect(['22:00', '7:05', '24:00', '12:60', '12'].map((t) => qualityAnswerProblem(time, t, 'en'))).toEqual([null, null, 'not_a_time', 'not_a_time', 'not_a_time']);
    const text = { id: 'x', label: 'X', kind: 'text', example: 'x' } as const;
    expect([qualityAnswerProblem(text, 'ß'.repeat(200), 'de'), qualityAnswerProblem(text, 'x'.repeat(201), 'de'), qualityAnswerProblem(text, ' \n ', 'de'), qualityAnswerProblem(text, '注文 📦', 'en')]).toEqual([null, 'too_long', 'empty', null]);
    const share = { id: 's', label: 'S', kind: 'number', min: 1, max: 100, example: '95' } as const;
    expect(['0', '1', '100', '100.1'].map((t) => qualityAnswerProblem(share, t, 'en'))).toEqual(['too_small', null, null, 'too_large']);
  });
});

describe('names', () => {
  test('find the kind of system and the entry in any language', () => {
    expect([qualitySystemNamed('webshop'), qualitySystemNamed('Boutique en ligne'), qualitySystemNamed('API'), qualitySystemNamed('Spaceship')]).toEqual(['web_shop', 'web_shop', 'api', null]);
    for (const system of QUALITY_SYSTEMS) for (const language of SPEC_LANGUAGES) expect(qualitySystemNamed(QUALITY_SYSTEM_NAMES[system].name[language])).toBe(system);
    for (const entry of QUALITY_CATALOGUE) for (const language of SPEC_LANGUAGES) expect(qualityEntryNamed(QUALITY_CATALOGUE, ` ${entry.name[language]!.toUpperCase()} `)?.id).toBe(entry.id);
  });

  test('a usual value that is for some kinds of system only shows for those', () => {
    const answer = QUALITY_CATALOGUE.find((e) => e.id === 'answer-time')!;
    expect([usualFor(answer, 'web_shop').length, usualFor(answer, 'mobile_app').length, usualFor(answer, null).length]).toEqual([1, 0, 1]);
  });
});

describe('an organisation’s entries', () => {
  const own: Omit<QualityEntry, 'id'> = {
    topic: 'support',
    name: { en: 'Letters' },
    systems: ['web_shop'],
    question: 'How soon does a letter get an answer?',
    sentence: { en: 'WHEN a customer writes a letter THEN THE office SHALL answer within {days} days' },
    blanks: [{ id: 'days', label: 'Days', kind: 'number', min: 1, max: 100, example: '10' }],
    usual: [],
    proof: 'A test letter each month.',
  };

  test('join the product’s in the order of the topics: changed, hidden and added', () => {
    const changes: QualityEntryChange[] = [
      { entryId: 'own-1', hidden: false, entry: own },
      { entryId: 'languages', hidden: true, entry: null },
      { entryId: 'availability', hidden: false, entry: { ...QUALITY_CATALOGUE.find((e) => e.id === 'availability')!, question: 'How many minutes may we be down?' } },
      // left over from an entry the product no longer has, with no words of its own: nothing to show
      { entryId: 'gone', hidden: true, entry: null },
    ];
    const all = organisationCatalogue(changes);
    expect(all).toHaveLength(QUALITY_CATALOGUE.length + 1);
    expect(all.find((e) => e.id === 'languages')).toMatchObject({ origin: 'product', hidden: true });
    expect(all.find((e) => e.id === 'availability')).toMatchObject({ origin: 'changed', hidden: false, question: 'How many minutes may we be down?' });
    const support = all.filter((e) => e.topic === 'support').map((e) => e.id);
    expect(support).toEqual(['support-answer', 'own-1']);
    expect(all.map((e) => QUALITY_TOPICS.indexOf(e.topic))).toEqual([...all.map((e) => QUALITY_TOPICS.indexOf(e.topic))].sort((a, b) => a - b));
    const german = questionsFor(all, 'web_shop', 'de');
    expect(german.leftOut).toBe(1);
    expect(german.entries.some((e) => e.id === 'own-1' || e.id === 'languages')).toBe(false);
    expect(questionsFor(all, 'web_shop', 'en').entries.some((e) => e.id === 'own-1')).toBe(true);
  });

  const codes = (change: Partial<Omit<QualityEntry, 'id'>>) => qualityEntryProblems({ ...own, ...change }).map((p) => ('word' in p ? `${p.code}:${p.word}` : 'blank' in p ? `${p.code}:${p.blank}` : p.code));

  test('are refused with the reason', () => {
    expect(codes({})).toEqual([]);
    expect(codes({ sentence: {} })).toEqual(['no_sentence']);
    expect(codes({ systems: [] })).toEqual(['no_systems']);
    expect(codes({ name: { de: 'Briefe' } })).toEqual(['name_missing']);
    expect(codes({ name: { en: 'Letters: _all_' } })).toEqual(['name_marks']);
    expect(codes({ sentence: { en: 'The office answers letters within {days} days' } })).toEqual(['not_ears']);
    expect(codes({ sentence: { en: 'WHEN a customer writes a letter THEN THE office SHALL answer quickly within {days} days' } })).toEqual(['vague:quickly']);
    expect(codes({ sentence: { en: 'WHEN a customer writes {what} THEN THE office SHALL answer' } })).toEqual(['blank_unknown:what', 'blank_unused:days']);
    expect(codes({ sentence: { en: 'WHEN a customer writes a {letter THEN THE office SHALL answer within {days} days' } })).toEqual(['brace_open']);
    expect(codes({ sentence: { en: 'WHEN a customer writes a letter} THEN THE office SHALL answer within {days} days' } })).toEqual(['brace_open']);
    expect(codes({ blanks: [...own.blanks, ...own.blanks] })).toEqual(['blank_twice:days']);
    expect(codes({ blanks: [{ ...own.blanks[0]!, example: '500' }] })).toEqual(['example_wrong:days']);
    expect(codes({ blanks: [{ id: 'days', label: 'Days', kind: 'text', example: { de: 'zehn' } }] })).toEqual(['example_missing:days']);
    expect(codes({ usual: [{ text: '10 days', source: { title: '', url: '', read: '' } }] })).toEqual(['usual_without_source']);
    expect(codes({ usual: [{ text: '10 days', source: { title: 'A page', url: 'http://example.test/a', read: '' } }] })).toEqual(['source_not_https']);
    expect(codes({ usual: [{ text: '10 days', source: { title: 'A page', url: 'javascript:alert(1)', read: '' } }] })).toEqual(['source_not_https']);
  });

  test('an example of a number is shown as the language writes it', () => {
    const blank = QUALITY_CATALOGUE.find((e) => e.id === 'growth')!.blanks[0]!;
    expect(SPEC_LANGUAGES.map((l) => exampleOfBlank(blank, l))).toEqual(['3,000,000', '3.000.000', '3\u00a0000\u00a0000']);
  });
});

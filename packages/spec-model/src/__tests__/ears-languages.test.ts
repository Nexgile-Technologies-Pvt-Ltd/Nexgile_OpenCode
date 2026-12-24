/**
 * LNG-3: acceptance criteria in German and French. The dictionary has every entry in every language, both linters read
 * 60 sentences of each language alike and refuse 20, and a document's headings, IDs, checks and analysis work in it.
 */
import { describe, expect, it, test } from 'bun:test';
import { analyzeRequirements, formatRequirementsAnalysis } from '../analyze.ts';
import { parseBugfixMd, validateBugfixMd } from '../bugfix.ts';
import { runSpecChecks } from '../checks.ts';
import { earsPatterns, getEarsPattern, isStrictEars, lintEarsRequirements, parseEarsStatement, parseRequirementsMd, renderEars } from '../ears.ts';
import {
  criterionLanguage,
  documentLanguage,
  EARS_LANGUAGES,
  LANGUAGE_CHECKS,
  proseLanguage,
  SPEC_LANGUAGES,
  specLanguageOf,
  unavailableChecks,
  unavailableChecksNote,
  writtenLanguage,
  type EarsLanguage,
  type SpecLanguage,
  type TranslatedLanguage,
} from '../ears-languages.ts';
import { lintEars, lintSpec, parseBugfix, parseRequirements, parseSpec } from '../grammar/index.ts';
import { findTemplatePlaceholders } from '../placeholders.ts';
import { idPrefixFromName, requirementHeadingText } from '../requirement-ids.ts';
import { sourceAnchorsOf } from '../source-anchors.ts';
import { FRENCH, FRENCH_REFUSED, GERMAN, GERMAN_REFUSED, type Refused, type Sentence } from './fixtures/ears-sentences.ts';

/** Every key of an entry, down to its lists and expressions. */
function keysOf(value: unknown, path = ''): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || value instanceof RegExp) return [path];
  return Object.entries(value).flatMap(([key, child]) => keysOf(child, path ? `${path}.${key}` : key));
}

/** A requirements document in `language` with these criteria under one requirement. */
function documentOf(language: SpecLanguage, criteria: readonly string[]): string {
  const { headings, userStory } = EARS_LANGUAGES[language];
  return [
    `# ${headings.document.text}: Test`,
    '',
    `## ${headings.requirements.text}`,
    '',
    `### ${requirementHeadingText('1', 'Test', language)}`,
    '',
    `**${headings.userStory.text}** ${userStory.replace(/[<>]/g, '')}`,
    '',
    `#### ${headings.criteria.text}`,
    '',
    ...criteria.map((c, i) => `${i + 1}. ${c}`),
    '',
  ].join('\n');
}

describe('the dictionary', () => {
  test('every language has every entry English has, except checks it names as missing', () => {
    const english = keysOf(EARS_LANGUAGES.en);
    expect(english.length).toBeGreaterThan(60);
    for (const language of SPEC_LANGUAGES) {
      const missing = english.filter((key) => !keysOf(EARS_LANGUAGES[language]).includes(key));
      const named = unavailableChecks(language);
      expect({ language, missing: missing.filter((key) => !named.some((check) => key.startsWith(`checks.${check}`))) }).toEqual({ language, missing: [] });
      expect(keysOf(EARS_LANGUAGES[language]).filter((key) => !english.includes(key))).toEqual([]);
    }
  });

  test('no entry is empty, and each list has words', () => {
    const walk = (value: unknown, path: string): void => {
      if (typeof value === 'string') expect({ path, empty: value.trim() === '' && !/beforeColon|thousands/.test(path) }).toEqual({ path, empty: false });
      else if (Array.isArray(value)) {
        expect({ path, length: value.length > 0 }).toEqual({ path, length: true });
        value.forEach((v, i) => walk(v, `${path}[${i}]`));
      } else if (value instanceof RegExp) expect(value.test('')).toBe(false);
      else if (typeof value === 'object' && value !== null) for (const [key, child] of Object.entries(value)) walk(child, `${path}.${key}`);
    };
    for (const language of SPEC_LANGUAGES) walk(EARS_LANGUAGES[language], language);
  });

  test('a check a language has no words for is left out and named, never run in English', () => {
    const { compound: _compound, edgeCases: _edgeCases, vague: _vague, ...rest } = EARS_LANGUAGES.fr.checks;
    const partial: EarsLanguage = { ...EARS_LANGUAGES.fr, checks: rest };
    expect(unavailableChecks(partial)).toEqual(['vague', 'compound', 'edgeCases']);
    expect(unavailableChecksNote(partial)).toBe('3 checks are not available for French yet: vague words; more than one behaviour in a criterion; missing edge cases.');
    expect(unavailableChecksNote({ ...partial, checks: { ...EARS_LANGUAGES.fr.checks, compound: undefined } })).toBe('1 check is not available for French yet: more than one behaviour in a criterion.');
    expect(unavailableChecks({ ...partial, checks: {} })).toEqual([...LANGUAGE_CHECKS]);
    for (const language of SPEC_LANGUAGES) expect(unavailableChecksNote(language)).toBeNull();
  });

  test('every template and example is a criterion of its own pattern, with its placeholders', () => {
    for (const language of SPEC_LANGUAGES) {
      for (const p of earsPatterns(language)) {
        expect({ p: p.template, is: parseEarsStatement(p.template, language)?.pattern }).toEqual({ p: p.template, is: p.id });
        expect({ p: p.example, is: parseEarsStatement(p.example, language)?.pattern, strict: isStrictEars(p.example, language) }).toEqual({ p: p.example, is: p.id, strict: true });
        const parts = p.template.match(/<[^<>]+>/g)!;
        const known: string[] = Object.values(EARS_LANGUAGES[language].parts);
        expect(parts.filter((part) => !known.includes(part))).toEqual([]);
        expect(findTemplatePlaceholders(p.template).map((f) => f.placeholder)).toEqual(parts);
      }
      for (const edge of Object.values(EARS_LANGUAGES[language].checks.edgeCases!)) expect(parseEarsStatement(edge.suggestion, language)).not.toBeNull();
    }
  });
});

describe.each([
  ['de', GERMAN, GERMAN_REFUSED],
  ['fr', FRENCH, FRENCH_REFUSED],
] as Array<[TranslatedLanguage, readonly Sentence[], readonly Refused[]]>)('sentences: %s', (language, good, refused) => {
  test('there are 60 criteria of all six patterns and 20 others, none twice', () => {
    expect(good).toHaveLength(60);
    expect(refused).toHaveLength(20);
    expect(new Set([...good, ...refused].map(([, text]) => text)).size).toBe(80);
    expect(new Set(good.map(([pattern]) => pattern)).size).toBe(6);
  });

  for (const [pattern, text] of good) {
    it(`${pattern}: ${text}`, () => {
      expect(parseEarsStatement(text, language)?.pattern).toBe(pattern);
      // both linters
      expect(lintEarsRequirements(parseRequirementsMd(documentOf(language, [text])))).toEqual([]);
      expect(lintEars(text, 'acceptance', language).filter((f) => f.code !== 'EARS005')).toEqual([]);
      expect(criterionLanguage(text)).toBe(language);
      // and it is no English criterion
      expect(parseEarsStatement(text)).toBeNull();
    });
  }

  for (const [code, text] of refused) {
    it(`refused (${code}): ${text}`, () => {
      expect(parseEarsStatement(text, language)).toBeNull();
      const parsed = parseRequirementsMd(documentOf(language, [text]), { language });
      expect(lintEarsRequirements(parsed).map((i) => i.severity)).toEqual(['error']);
      expect(lintEars(text, 'acceptance', language).map((f): string => f.code).filter((c) => c !== 'EARS005')).toEqual([code]);
    });
  }

  test('a whole document of the 60 has no finding of the form in runSpecChecks, and says its language', () => {
    const result = runSpecChecks([{ kind: 'requirements', markdown: documentOf(language, good.map(([, text]) => text)) }]);
    expect(result.findings.filter((f) => f.code.startsWith('EARS') && f.code !== 'EARS005')).toEqual([]);
    expect(result.languages).toEqual([{ file: 'requirements', language, unavailable: [] }]);
    expect(result.analysis!.earsCount).toBe(60);
    expect(result.traceability!.criteria).toHaveLength(60);
  });
});

describe('reading a German criterion', () => {
  test('the parts: the subject stands after MUSS, NICHT far from DARF', () => {
    expect(parseEarsStatement('WENN der Kunde, der angemeldet ist, storniert, DARF das neue System die Zahlung NICHT erstatten', 'de')).toEqual({
      pattern: 'event',
      trigger: 'der Kunde, der angemeldet ist, storniert',
      system: 'das neue System',
      response: 'die Zahlung erstatten',
      negative: true,
    });
    expect(parseEarsStatement('SOLANGE a gilt, WENN b gilt, DANN MUSS PayNow antworten', 'de')).toEqual({
      pattern: 'complex',
      state: 'a gilt',
      trigger: 'b gilt',
      system: 'PayNow',
      response: 'antworten',
      negative: false,
    });
    expect(parseEarsStatement('Das System MUSS Daten zeigen, die nicht geprüft sind', 'de')).toMatchObject({ negative: false, response: 'Daten zeigen, die nicht geprüft sind' });
  });

  test('small letters are read too, and both linters say so in their way', () => {
    const text = 'Wenn der Kunde zahlen muss, muss das System den Betrag anzeigen';
    expect(parseEarsStatement(text, 'de')).toMatchObject({ pattern: 'event', trigger: 'der Kunde zahlen muss', system: 'das System' });
    expect(isStrictEars(text, 'de')).toBe(false);
    const issues = lintEarsRequirements(parseRequirementsMd(documentOf('de', [text])));
    expect(issues.map((i) => [i.severity, i.message])).toEqual([['warning', 'Criterion 1.1: write the EARS keywords (WENN, SOLANGE, FALLS, DANN, SOFERN, MUSS) in capitals.']]);
  });

  test('the messages name the German words', () => {
    const issues = lintEarsRequirements(parseRequirementsMd(documentOf('de', ['Das System sollte schnell sein', 'Das System MUSS die Karte NICHT belasten']), { language: 'de' }));
    expect(issues.map((i) => i.message)).toEqual([
      'Criterion 1.1 uses "sollte" instead of MUSS; rewrite it in EARS form, e.g. "WENN <Auslöser>, MUSS <das System> <Reaktion>".',
      'Criterion 1.2 says "MUSS … NICHT", which does not say what the system has to do; write MUSS or DARF NICHT, e.g. "WENN <Auslöser>, MUSS <das System> <Reaktion>".',
    ]);
  });

  test('soft hyphens, decomposed letters, ß, no-break spaces and bold keywords change nothing', () => {
    const plain = parseEarsStatement('WÄHREND die Straße gesperrt ist, MÜSSEN Fahrer die Größe prüfen', 'de');
    expect(plain).not.toBeNull();
    for (const text of [
      'WÄH\u00adREND die Stra\u00adße gesperrt ist, MÜS\u00adSEN Fahrer die Größe prüfen',
      'WÄHREND die Straße gesperrt ist, MÜSSEN Fahrer die Größe prüfen'.normalize('NFD'),
      'WÄHREND\u00a0die Straße gesperrt ist, MÜSSEN\u202fFahrer die Größe prüfen',
      '**WÄHREND** die Straße gesperrt ist, **MÜSSEN** Fahrer die Größe prüfen',
    ]) {
      expect(parseEarsStatement(text, 'de')).toEqual(plain);
      expect(lintEars(text, 'acceptance', 'de')).toEqual([]);
    }
    for (const muss of ['MUß', 'MUẞ']) expect(parseEarsStatement(`Das System ${muss} die Straße prüfen`, 'de')).toMatchObject({ pattern: 'ubiquitous', response: 'die Straße prüfen' });
  });

  test('ß before THEN in an English criterion keeps the letters in their place', () => {
    expect(parseEarsStatement('WHEN the Straße is ß THEN THE system SHALL ask for it')).toMatchObject({ trigger: 'the Straße is ß', system: 'THE system' });
  });
});

describe('reading a French criterion', () => {
  test('the parts: elision, either apostrophe, NE … PAS, accents left out on capitals', () => {
    expect(parseEarsStatement("LORSQU’un client annule, l'application NE DOIT PAS débiter la carte", 'fr')).toEqual({
      pattern: 'event',
      trigger: 'un client annule',
      system: "l'application",
      response: 'débiter la carte',
      negative: true,
    });
    expect(parseEarsStatement('LA OÙ le module est acheté, le système DOIT créer une relance', 'fr')).toMatchObject({ pattern: 'optional', feature: 'le module est acheté' });
    expect(parseEarsStatement("S'IL manque un nom, ALORS le système DOIT le demander", 'fr')).toMatchObject({ pattern: 'unwanted', condition: 'IL manque un nom' });
  });

  test('the information system "le SI" is no keyword, and a verb with s\' is no condition', () => {
    expect(parseEarsStatement('SI le SI comptable échoue, ALORS le système DOIT prévenir le SI central', 'fr')).toMatchObject({ pattern: 'unwanted', condition: 'le SI comptable échoue' });
    expect(parseEarsStatement("QUAND le client s'inscrit, le système DOIT créer un compte", 'fr')).toMatchObject({ pattern: 'event', trigger: "le client s'inscrit" });
  });
});

describe('a document and its language', () => {
  test('its own front matter wins over the project, then what it is written in, then the project, then English', () => {
    const german = [GERMAN[0]![1]];
    expect(documentLanguage('---\nlanguage: fr\n---\n', german, 'de')).toEqual({ language: 'fr', source: 'document' });
    expect(documentLanguage('# x\n', german, 'fr')).toEqual({ language: 'de', source: 'text' });
    expect(documentLanguage('# x\n', ['THE system SHALL save', german[0]!], 'de')).toEqual({ language: 'de', source: 'text' });
    expect(documentLanguage('# x\n', ['THE system SHALL save', german[0]!])).toEqual({ language: 'en', source: 'text' });
    expect(documentLanguage('# x\n', ['Das System sollte schnell sein und nicht warten'])).toEqual({ language: 'de', source: 'text' });
    expect(documentLanguage('# x\n', [], 'de')).toEqual({ language: 'de', source: 'project' });
    expect(documentLanguage('# x\n', [])).toEqual({ language: 'en', source: 'default' });
  });

  test('the language written in front matter: codes, regions, names, quotes, comments and CRLF; other front matter is none', () => {
    const of = (line: string) => writtenLanguage(`---\ntitle: x\n${line}\n---\n# T\n`);
    expect(of('language: de')).toEqual({ value: 'de', line: 3, endLine: 4 });
    expect(of('language: "de-AT" # Austria')?.value).toBe('de-AT');
    expect(of("Language: 'Français'")?.value).toBe('Français');
    expect(writtenLanguage('\ufeff---\r\nlanguage: fr\r\n---\r\n')).toEqual({ value: 'fr', line: 2, endLine: 3 });
    expect(of('owner: x')).toBeNull();
    expect(writtenLanguage('---\nlanguage: de\n# never closed\n')).toBeNull();
    expect(writtenLanguage('# T\n\n---\nlanguage: de\n---\n')).toBeNull();
    expect(['de-AT', 'DE', 'Deutsch', 'german', 'Français', 'es', ''].map(specLanguageOf)).toEqual(['de', 'de', 'de', 'de', 'fr', null, null]);
    expect(proseLanguage('Bestätigung per E-Mail')).toBeNull();
  });

  test('a language the checks do not know is named on its line, and the text decides', () => {
    const result = runSpecChecks([{ kind: 'requirements', markdown: `---\nlanguage: es\n---\n\n${documentOf('de', [GERMAN[0]![1]])}` }]);
    expect(result.languages[0]!.language).toBe('de');
    expect(result.findings.filter((f) => f.code === 'SPEC_LANGUAGE_UNKNOWN')).toMatchObject([
      { line: 2, file: 'requirements', source: 'frontMatter', severity: 'warning', messageKey: 'specs.productDocs.checks.languageUnknown', values: { value: 'es', language: 'Deutsch' } },
    ]);
  });

  test('front matter is not part of the introduction', () => {
    expect(parseRequirementsMd(`---\nlanguage: de\n---\n\n${documentOf('de', [])}`)).toMatchObject({ introduction: '', language: 'de', languageSource: 'document', title: 'Anforderungsdokument: Test' });
  });
});

describe('headings and IDs in each language', () => {
  for (const language of SPEC_LANGUAGES) {
    const { headings } = EARS_LANGUAGES[language];
    const criterion = getEarsPattern('event', language).example;
    const text = [
      `# ${headings.document.text}: Checkout`,
      '',
      `## ${headings.introduction.text}`,
      '',
      'A shop.',
      '',
      `## ${headings.terminology.text}`,
      '',
      '- **Cart**: what a person wants to buy',
      '',
      `## ${headings.requirements.text}`,
      '',
      `### ${requirementHeadingText('3', 'One', language)}`,
      '',
      `**${headings.userStory.text}** ${EARS_LANGUAGES[language].userStory.replace(/[<>]/g, '')}`,
      '',
      `#### ${headings.criteria.text}`,
      '',
      `1. ${criterion}`,
      `2. ${criterion}`,
      '   and the rest of the sentence',
      '',
      `### ${requirementHeadingText('REQ-CHK-003', 'Two', language)}`,
      '',
      `**${headings.criteria.text}:**`,
      '',
      `- AC-CHK-003.4: ${criterion}`,
      '',
      `## ${headings.behaviourRules.text}`,
      '',
      'All of them.',
      '',
    ].join('\n');

    test(`${language}: the same IDs, titles, stories and sections in both parsers`, () => {
      const grammar = parseRequirements(text);
      expect(grammar.diagnostics).toEqual([]);
      expect(grammar.title).toBe('Checkout');
      expect(grammar.requirements.map((r) => [r.id, r.title])).toEqual([['3', 'One'], ['REQ-CHK-003', 'Two']]);
      expect(grammar.criteria.map((c) => c.id)).toEqual(['3.1', '3.2', 'AC-CHK-003.4']);
      expect(grammar.requirements[0]!.userStory).toBe(EARS_LANGUAGES[language].userStory.replace(/[<>]/g, ''));
      expect(grammar.language).toBe(language);

      const parsed = parseRequirementsMd(text);
      expect(parsed.requirements.map((r) => [r.id, r.title])).toEqual([['3', 'One'], ['REQ-CHK-003', 'Two']]);
      expect(parsed.requirements[0]!.criteria.map((c) => [c.id, c.ears?.pattern])).toEqual([['3.1', 'event'], ['3.2', 'event']]);
      expect(parsed.requirements[0]!.userStory).toBe(grammar.requirements[0]!.userStory!);
      expect(parsed.introduction).toBe('A shop.');
      expect(parsed.glossary).toEqual({ Cart: 'what a person wants to buy' });
      expect(sourceAnchorsOf(text, 'requirements').filter((a) => a.kind !== 'heading').map((a) => a.id)).toEqual(['3', '3.1', '3.2', 'REQ-CHK-003', 'AC-CHK-003.4']);
    });

    test(`${language}: soft hyphens, decomposed letters and capitals in the headings`, () => {
      const odd = text
        .split('\n')
        .map((line) => (line.startsWith('#') ? line.normalize('NFD').replace(/([a-z])([a-z])(?=[a-z]*$)/i, '$1\u00ad$2') : line))
        .join('\n');
      if (language !== 'en') expect(parseRequirements(odd).criteria.map((c) => c.id)).toEqual(['3.1', '3.2', 'AC-CHK-003.4']);
      const capitals = text.split('\n').map((line) => (/^#{2,6} /.test(line) ? line.toUpperCase() : line)).join('\n');
      expect(parseRequirements(capitals).criteria.map((c) => c.id)).toEqual(['3.1', '3.2', 'AC-CHK-003.4']);
      expect(parseRequirementsMd(capitals).requirements.map((r) => r.id)).toEqual(['3', 'REQ-CHK-003']);
    });
  }

  test('a prefix made from a German or French name: umlauts, ß, œ and the small words left out', () => {
    expect(idPrefixFromName('Straße')).toBe('STR');
    expect(idPrefixFromName('Überweisung')).toBe('UBR');
    expect(idPrefixFromName('Zahlung und Rechnung für Kunden', 'de')).toBe('ZRK');
    expect(idPrefixFromName('Gestion de la facturation', 'fr')).toBe('GF');
    expect(idPrefixFromName('Œuvres', 'fr')).toBe('OVR');
    expect(idPrefixFromName('Оплата')).toBe('SPEC');
  });

  test('a criterion written with another requirement\'s ID, and one with no numbered item, are named as in English', () => {
    const doc = documentOf('de', ['AC-CHK-002.1: WENN a, MUSS das System b tun']).replace('Anforderung 1:', 'REQ-CHK-003:');
    expect(parseRequirements(doc).diagnostics.map((d) => d.code)).toContain('SPEC112');
  });
});

describe('a document that mixes two languages', () => {
  const mixed = documentOf('de', [GERMAN[0]![1], 'THE system SHALL save the order', GERMAN[1]![1], 'WHEN it ends THEN THE system SHALL say so', 'QUAND le client paie, le système DOIT répondre']);

  test('names the lines in the wrong language once for each requirement, and does not judge their form', () => {
    const result = runSpecChecks([{ kind: 'requirements', markdown: mixed }]);
    const about = result.findings.filter((f) => f.code.startsWith('EARS'));
    expect(about.map((f) => [f.code, f.line, f.message])).toEqual([
      ['EARS007', 12, 'Requirement 1 has criteria in English on lines 12 and 14; this document is in German.'],
      ['EARS007', 15, 'Requirement 1 has criteria in French on line 15; this document is in German.'],
    ]);
    // the desktop's panel, whose linter counts lines from 0, says the same
    expect(lintEarsRequirements(parseRequirementsMd(mixed)).map((i) => [i.severity, i.line, i.language, i.message])).toEqual([
      ['warning', 11, 'en', about[0]!.message],
      ['warning', 14, 'fr', about[1]!.message],
    ]);
  });

  test('its criteria are still read, so the traceability and the analysis have them', () => {
    const parsed = parseRequirementsMd(mixed);
    expect(parsed.requirements[0]!.criteria.map((c) => [c.language ?? null, c.ears?.pattern])).toEqual([[null, 'event'], ['en', 'ubiquitous'], [null, 'event'], ['en', 'event'], ['fr', 'event']]);
    expect(analyzeRequirements(mixed).earsCount).toBe(5);
  });

  test('an English document with German criteria in it says so too', () => {
    const text = documentOf('en', ['THE system SHALL save', 'THE system SHALL load', GERMAN[0]![1]]);
    expect(lintSpec(parseSpec('x', { requirements: text })).filter((d) => d.code.startsWith('EARS')).map((d) => d.message)).toEqual(['Requirement 1 has criteria in German on line 13; this document is in English.']);
  });

  test('two requirements get one each; a stable ID is named as it is', () => {
    const second = documentOf('de', [GERMAN[0]![1], GERMAN[1]![1], 'THE system SHALL save']).split('\n').slice(4).join('\n').replace('Anforderung 1:', 'REQ-CHK-002:');
    const messages = runSpecChecks([{ kind: 'requirements', markdown: `${mixed}\n${second}` }]).findings.filter((f) => f.code === 'EARS007' && f.message.includes('English')).map((f) => f.message);
    expect(messages).toHaveLength(2);
    expect(messages[1]).toStartWith('REQ-CHK-002 has criteria in English on line ');
  });
});

describe('the analysis', () => {
  const german = (criteria: readonly string[], title = 'Test') => analyzeRequirements(documentOf('de', criteria).replace('Als Rolle', 'Als Kunde').replace(': Test', `: ${title}`));

  test('a German document with all six patterns has no finding of the form or of its words', () => {
    const doc = documentOf('de', earsPatterns('de').map((p) => p.example)).replace('## Anforderungen', '## Einleitung\n\nAnmeldung für Kunden.\n\n## Anforderungen');
    const result = runSpecChecks([{ kind: 'requirements', markdown: doc }]);
    expect(result.findings.filter((f) => f.code !== 'ANALYZE_MISSING_EDGE_CASE' && !/name the system/.test(f.message))).toEqual([]);
  });

  test('"Das System sollte schnell sein" is flagged as not in the form and as vague', () => {
    const codes = runSpecChecks([{ kind: 'requirements', markdown: documentOf('de', ['Das System sollte schnell sein']) }], { language: 'de' }).findings.map((f) => f.code);
    expect(codes).toContain('EARS_FORM');
    expect(codes).toContain('EARS001');
    expect(codes).toContain('EARS005');
    // "schneller" is a vague speed and a comparison without a number: it is named once
    expect(lintEars('WENN eine Zahlung kommt, MUSS der Prüfstand schneller als der alte antworten', 'acceptance', 'de').find((f) => f.code === 'EARS005')?.message).toStartWith('Vague term: schneller. ');
    expect(codes).toContain('ANALYZE_AMBIGUITY');
  });

  test('MUSS against DARF NICHT under the same condition is a contradiction, in French too', () => {
    const contradiction = german(['WENN der Kunde storniert, MUSS das System die Zahlung erstatten', 'WENN der Kunde storniert, DARF das System die Zahlung NICHT erstatten']).findings.filter((f) => f.category === 'inconsistency');
    expect(contradiction.map((f) => [f.severity, f.message])).toEqual([
      ['error', 'Criteria 1.1 and 1.2 contradict each other: under the same condition one says MUSS and the other DARF NICHT "die Zahlung erstatten".'],
    ]);
    const french = analyzeRequirements(documentOf('fr', ['QUAND le client annule, le système DOIT rembourser le paiement', 'QUAND le client annule, le système NE DOIT PAS rembourser le paiement']));
    expect(french.findings.filter((f) => f.category === 'inconsistency').map((f) => f.message)).toEqual([
      'Criteria 1.1 and 1.2 contradict each other: under the same condition one says DOIT and the other NE DOIT PAS "rembourser le paiement".',
    ]);
  });

  test('amounts: 1,5 Minuten and 90 Sekunden are the same, 1.000 and 2.000 Zeichen are not', () => {
    const clash = (a: string, b: string) => german([`WENN der Bericht startet, MUSS das System alle fertigen Seiten in ${a} an den Empfänger senden`, `WENN der Bericht startet, MUSS das System alle fertigen Seiten in ${b} an den Empfänger senden`]).findings.some((f) => f.message.includes('different limits'));
    expect(clash('1,5 Minuten', '90 Sekunden')).toBe(false);
    expect(clash('90 Sekunden', '2 Minuten')).toBe(true);
    expect(clash('1.000 Zeichen', '2.000 Zeichen')).toBe(true);
    expect(clash('1.000 Zeichen', '1000 Zeichen')).toBe(false);
    const french = analyzeRequirements(documentOf('fr', ['QUAND le rapport démarre, le système DOIT garder dans son journal 1\u202f000 caractères', 'QUAND le rapport démarre, le système DOIT garder dans son journal 2 000 caractères']));
    expect(french.findings.some((f) => f.message.includes('different limits'))).toBe(true);
  });

  test('missing edge cases are found with German words, and the suggestion is German', () => {
    const missing = german(['WENN der Kunde das Formular absendet, MUSS das System es speichern'], 'Bestellformular').findings.filter((f) => f.category === 'missing-edge-case');
    expect(missing.map((f) => f.message)).toEqual([
      'Requirement 1 takes user input but no criterion says what happens with invalid, empty or oversized input.',
      'Requirement 1 depends on I/O (network, storage or another service) but no criterion covers a failure or timeout.',
    ]);
    expect(missing[0]!.suggestion).toStartWith('FALLS <die Eingabe>');
    const covered = german(['WENN der Kunde das Formular absendet, MUSS das System es speichern', 'FALLS ein Feld leer ist, DANN MUSS das System es nennen', 'FALLS das Speichern fehlschlägt, DANN MUSS das System die Daten behalten']);
    expect(covered.findings.filter((f) => f.category === 'missing-edge-case')).toEqual([]);
  });

  // #1121: "IF the mail server does not answer" was called a requirement without a criterion for a failure
  test.each([
    ['en', 'WHEN the street is chosen THEN THE service SHALL send the text to the officer with the role of the town', 'IF the mail server does not answer THEN THE service SHALL keep the text', 'IF a person does not have the role of the town THEN THE service SHALL say so'],
    ['de', 'WENN die Straße gewählt ist, MUSS der Dienst den Text an die Person mit der Rolle der Stadt senden', 'FALLS der Dienst der Post nicht antwortet, DANN MUSS der Dienst den Text behalten', 'FALLS eine Person keine Rolle der Stadt hat, DANN MUSS der Dienst es sagen'],
    ['fr', 'QUAND la rue est choisie, le service DOIT envoyer le texte à la personne qui a le rôle de la ville', 'SI le serveur ne répond pas, ALORS le service DOIT garder le texte', "SI une personne n'a pas le rôle de la ville, ALORS le service DOIT le dire"],
  ] as const)('a server that does not answer and a person without the role cover their cases (%s)', (language, expected, failure, permission) => {
    const missing = (criteria: string[]) => analyzeRequirements(documentOf(language, criteria)).findings.filter((f) => f.category === 'missing-edge-case').map((f) => (f.message.includes('failure or timeout') ? 'failure' : f.message.includes('without permission') ? 'permission' : 'other')).filter((f) => f !== 'other');
    expect(missing([expected])).toEqual(['failure', 'permission']);
    expect(missing([expected, failure])).toEqual(['permission']);
    expect(missing([expected, permission])).toEqual(['failure']);
    expect(missing([expected, failure, permission])).toEqual([]);
  });

  test('a role by its name, and a list that holds none of its things, cover their cases too', () => {
    const missing = (criteria: string[]) => analyzeRequirements(documentOf('de', criteria).replace(/^---[\s\S]*?---\n/, '')).findings.filter((f) => f.category === 'missing-edge-case').length;
    const rights = 'WHEN a Merchant Admin opens the page THEN THE app SHALL show the start day';
    expect(missing([rights])).toBe(1);
    for (const who of ['a person without the Merchant Admin role', 'a person who does not have the shop owner role', 'a user without any permission'])
      expect([who, missing([rights, `IF ${who} opens the page THEN THE app SHALL refuse it`])]).toEqual([who, 0]);
    const list = 'WHEN a person opens the month THEN THE app SHALL show the list of refunds';
    expect(missing([list])).toBe(1);
    expect(missing([list, 'IF the month contains no refunds THEN THE app SHALL show 0'])).toBe(0);
    expect(missing([list, 'IF the shop has no start day THEN THE app SHALL show the first month'])).toBe(1);
  });

  test('a criterion for an input that matches nothing says what happens with a wrong one', () => {
    const missing = (language: 'en' | 'de' | 'fr', criteria: string[]) =>
      analyzeRequirements(language === 'en' ? documentOf('de', criteria).replace(/^---[\s\S]*?---\n/, '') : documentOf(language, criteria)).findings.filter((f) => f.message.includes('takes user input')).length;
    const cases = {
      en: ['WHEN the helper types a code THEN THE app SHALL show the order', 'IF the code matches no order THEN THE app SHALL say so'],
      de: ['WENN der Helfer einen Code in das Eingabefeld tippt, MUSS die App die Bestellung zeigen', 'FALLS der Code zu keiner Bestellung passt, DANN MUSS die App es sagen'],
      fr: ['QUAND le code est saisi, l’application DOIT montrer la commande', 'SI le code ne correspond à aucune commande, ALORS l’application DOIT le dire'],
    } as const;
    for (const language of ['en', 'de', 'fr'] as const) {
      expect([language, missing(language, cases[language].slice(0, 1))]).toEqual([language, 1]);
      expect([language, missing(language, [...cases[language]])]).toEqual([language, 0]);
    }
  });

  test('an email that the system sends is no input of a person, its address in a form is', () => {
    const cases = {
      en: ['WHEN a tenant comes near its limit THEN THE service SHALL send one email to its contacts', 'WHEN a person gives an email address THEN THE app SHALL keep it'],
      de: ['WENN ein Mandant seinem Limit nahekommt, MUSS der Dienst eine E-Mail an die Kontakte senden', 'WENN eine Person ihre E-Mail-Adresse angibt, MUSS die App sie behalten'],
      fr: ['QUAND un client approche de sa limite, le service DOIT envoyer un e-mail aux contacts', 'QUAND une personne donne son adresse e-mail, l’application DOIT la garder'],
    } as const;
    for (const language of ['en', 'de', 'fr'] as const) {
      const asked = cases[language].map((criterion) => analyzeRequirements(documentOf(language, [criterion]).replace(language === 'en' ? /^---[\s\S]*?---\n/ : /$^/, '')).findings.some((f) => f.message.includes('takes user input')));
      expect([language, ...asked]).toEqual([language, false, true]);
    }
  });

  test('a refusal and its message are one behaviour in each language, a third one still counts', () => {
    const cases = {
      en: ['IF the end date is missing THEN THE system SHALL refuse the pause and show that an end date is required', ' and send an email'],
      de: ['WENN dreimal ein falsches Kennwort kommt, MUSS das System das Konto sperren und eine Meldung anzeigen', ''],
      fr: ['SI la date de fin manque, ALORS le système DOIT refuser la pause et afficher que la date est obligatoire', ' et envoyer un e-mail'],
    } as const;
    for (const language of ['en', 'de', 'fr'] as const) {
      const found = (criterion: string) => analyzeRequirements(documentOf(language, [criterion])).findings.filter((f) => f.message.includes('more than one behaviour')).length;
      const [refusal, third] = cases[language];
      expect([language, found(refusal)]).toEqual([language, 0]);
      if (third) expect([language, found(refusal + third)]).toEqual([language, 1]);
    }
  });

  test('a user story, a pronoun and two behaviours are judged in the language', () => {
    expect(german(['Das System MUSS die Datei speichern und den Kunden benachrichtigen']).findings.some((f) => f.message.includes('more than one behaviour'))).toBe(true);
    expect(german(['WENN der Kunde bestellt, MUSS es eine Nachricht senden']).findings.some((f) => f.message === 'Criterion 1.1 refers to "es" without saying what.')).toBe(true);
    // the object can stand first: the clause before it says what "sie" is, and without one nothing does
    expect(german(['WENN eine Zahlung kommt, MUSS der Prüfstand sie annehmen']).findings.filter((f) => f.message.includes('without saying what'))).toEqual([]);
    expect(german(['Der Prüfstand MUSS sie annehmen']).findings.some((f) => f.message === 'Criterion 1.1 refers to "sie" without saying what.')).toBe(true);
    const story = analyzeRequirements(documentOf('fr', [FRENCH[0]![1]]).replace(/En tant que.*/, 'Le client veut payer'));
    expect(story.findings.map((f) => f.message)).toContain(`Requirement 1's user story is not in the "En tant que …, je veux …, afin de …" form.`);
    expect(analyzeRequirements(documentOf('fr', [FRENCH[0]![1]])).findings.filter((f) => f.message.includes('user story'))).toEqual([]);
  });

  test('the report names the language only through its result', () => {
    const analysis = german([GERMAN[0]![1]]);
    expect(analysis.language).toBe('de');
    expect(analysis.unavailable).toBeUndefined();
    expect(formatRequirementsAnalysis({ ...analysis, unavailable: unavailableChecksNote({ ...EARS_LANGUAGES.de, checks: {} })! })).toContain('6 checks are not available for German yet');
  });
});

describe('a bug report', () => {
  const report = [
    '# Bugfix-Dokument: Doppelte Mail',
    '',
    '## Zusammenfassung',
    '',
    'Zwei Mails statt einer.',
    '',
    '## Aktuelles Verhalten',
    '',
    '1. Bestellung öffnen',
    '',
    '- C1: WENN der Kunde bestellt DANN sendet das System zwei Mails',
    '',
    '## Erwartetes Verhalten',
    '',
    '- E1: WENN der Kunde bestellt, MUSS das System genau eine Mail senden',
    '',
    '## Unverändertes Verhalten',
    '',
    '- U1: WENN der Kunde storniert, MUSS das System weiterhin eine Mail senden',
    '- U2: WENN der Kunde zahlt, MUSS das System eine Rechnung senden',
    '',
    '## Ursache',
    '',
    'Der Auftrag läuft zweimal.',
    '',
  ].join('\n');

  test('its sections and IDs are read in German, with the forms of each section', () => {
    const file = parseBugfix(report);
    expect(file).toMatchObject({ title: 'Doppelte Mail', language: 'de' });
    expect(file.criteria.filter((c) => /^[CEU]\d$/.test(c.id)).map((c) => [c.id, c.kind])).toEqual([['C1', 'current'], ['C1', 'current'], ['E1', 'expected'], ['U1', 'unchanged'], ['U2', 'unchanged']]);
    const codes = lintSpec(parseSpec('x', { bugfix: report })).filter((d) => d.code.startsWith('EARS')).map((d) => [d.code, d.line]);
    expect(codes).toEqual([['EARS006', 20]]);
    expect(parseBugfixMd(report).expectedCriteria).toHaveLength(0);
  });

  test('what is missing is named with the German headings', () => {
    const issues = validateBugfixMd(report.replace('## Ursache', '## Anhang').replace('1. Bestellung öffnen', 'Bestellung öffnen'));
    expect(issues.map((i) => i.message)).toEqual([
      'Missing "## Ursache" section.',
      'Aktuelles Verhalten has no numbered steps to reproduce.',
      'Erwartetes Verhalten has no EARS criterion ("WENN …, MUSS … …").',
    ]);
  });

  test('a French one', () => {
    const text = report
      .replace('Aktuelles Verhalten', 'Comportement actuel')
      .replace('Erwartetes Verhalten', 'Comportement attendu')
      .replace('Unverändertes Verhalten', 'Comportement inchangé')
      .replace(/- U1.*/, "- U1: QUAND le client annule, le système DOIT continuer à envoyer un message")
      .replace(/- U2.*\n/, '')
      .replace(/- E1.*/, "- E1: QUAND le client commande, le système DOIT envoyer un seul message");
    expect(parseBugfix(text).criteria.map((c) => c.kind)).toEqual(['current', 'current', 'expected', 'unchanged']);
    expect(lintSpec(parseSpec('x', { bugfix: text })).filter((d) => d.code.startsWith('EARS'))).toEqual([]);
  });
});

describe('writing a pattern', () => {
  test('the parts given are filled in, the others stay placeholders; a name at the start gets its capital letter', () => {
    expect(renderEars('event', { trigger: 'der Kunde bestellt', system: 'der Dienst' }, 'de')).toBe('WENN der Kunde bestellt, MUSS der Dienst <Reaktion>');
    expect(renderEars('ubiquitous', { system: 'die Anwendung', response: 'antworten' }, 'de')).toBe('Die Anwendung MUSS antworten');
    expect(renderEars('ubiquitous', {}, 'fr')).toBe('<le système> DOIT <réponse>');
    expect(renderEars('event', { trigger: 'the total is $& or $1' })).toBe('WHEN the total is $& or $1 THEN THE <system> SHALL <response>');
  });
});

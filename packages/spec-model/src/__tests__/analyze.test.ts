import { describe, expect, it } from 'bun:test';
import { analyzeRequirements, buildAnalyzeRequirementsPrompt, compareCriteria, formatRequirementsAnalysis } from '../analyze.ts';
import { vagueWords, type SpecLanguage } from '../ears-languages.ts';
import { builtInTemplate } from '../templates.ts';

const DOC = `# Requirements Document: Uploads

## Introduction

Users upload files to share them.

## Requirements

### Requirement 1: Upload a file

**User Story:** As a user, I want to upload a file, so that I can share it

#### Acceptance Criteria

1. WHEN the user drops a file THEN THE system SHALL upload it within 2 seconds
2. WHEN the user drops a file THEN THE system SHALL upload it within 5 seconds
3. The upload should be fast
4. WHEN the upload finishes THEN THE system SHALL show the file in the list

### Requirement 2: Delete

#### Acceptance Criteria

1. WHEN the owner clicks delete THEN THE app SHALL remove the file
2. WHEN the owner clicks delete THEN THE app SHALL NOT remove the file
`;

describe('analyzeRequirements', () => {
  it('reads the name of a value as no wording of the rule', () => {
    const vague = (criterion: string) => analyzeRequirements(`### Requirement 1: Orders\n#### Acceptance Criteria\n${criterion}`).findings.flatMap((f) => /uses the vague term "(.+)"\.$/.exec(f.message)?.[1] ?? []);
    expect(vague('1. IF an order has more than {Most items} items THEN THE shop SHALL refuse the order\n\n   _Value: Most items: 60; DE: 80_')).toEqual([]);
    // a name that nobody gave a value for stays in the text the reader gets
    expect(vague('1. IF an order has more than {Most items} items THEN THE shop SHALL refuse the order')).toEqual(['Most']);
    expect(vague('1. IF most orders have more than {Most items} items THEN THE shop SHALL refuse the order\n\n   _Value: Most items: 60; DE: 80_')).toEqual(['most']);
  });
  it('reads "UTC instant" as a point in time, and "anyone other than the author" as somebody without the right', () => {
    const messages = (criterion: string) => analyzeRequirements(`### Requirement 1: Posts\n#### Acceptance Criteria\n${criterion}`).findings.map((f) => f.message);
    expect(messages('1. WHEN a time is chosen THEN THE system SHALL store it as the equivalent UTC instant').filter((m) => m.includes('vague term'))).toEqual([]);
    expect(messages('1. WHEN a time is chosen THEN THE system SHALL give an instant answer').filter((m) => m.includes('vague term "instant"'))).toHaveLength(1);
    const noDenial = (criteria: string) => messages(criteria).filter((m) => m.includes('a user without permission'));
    expect(noDenial('1. WHILE a post is private THE system SHALL show it')).toHaveLength(1);
    for (const who of ['WHEN anyone other than the author asks for the post', 'IF a user other than the author asks for the post', 'IF a signed-out visitor asks for the post'])
      expect(noDenial(`1. WHILE a post is private THE system SHALL show it\n2. ${who} THEN THE system SHALL answer "Post not found"`)).toEqual([]);
  });
  const a = analyzeRequirements(DOC);
  const msgs = a.findings.map((f) => `${f.category}|${f.criterionId ?? f.requirementId ?? ''}|${f.message}`);

  it('counts requirements and criteria', () => {
    expect(a.requirementCount).toBe(2);
    expect(a.criterionCount).toBe(6);
    expect(a.earsCount).toBe(5);
  });

  it('finds inconsistencies', () => {
    expect(msgs.some((m) => m.startsWith('inconsistency|1.2|') && m.includes('different limits'))).toBe(true);
    expect(msgs.some((m) => m.startsWith('inconsistency|2.2|') && m.includes('contradict'))).toBe(true);
    expect(msgs.some((m) => m.includes('name the system in 2 different ways'))).toBe(true);
    // a template's `<system>` beside the name that a person wrote is no second name
    const begun = analyzeRequirements('### Requirement 1: Replay\n#### Acceptance Criteria\n1. WHEN a run ends THEN THE bench SHALL write a report\n2. WHEN <trigger> THEN THE <system> SHALL <response>');
    expect(begun.findings.some((f) => f.message.includes('name the system in'))).toBe(false);
  });

  it('a comparison or bold text in a criterion is no placeholder of a template', () => {
    const doc = (criterion: string) => analyzeRequirements(`### Requirement 1: Dome\n#### Acceptance Criteria\n1. ${criterion}`).findings.some((f) => f.message === 'Criterion 1.1 still has template placeholders.');
    expect(doc('IF the load is < 5 kg and the wind is > 3 m/s THEN THE dome SHALL show the word <b>Closed</b>')).toBe(false);
    expect(doc('IF the load is <limit> kg THEN THE dome SHALL close')).toBe(true);
  });

  it('finds ambiguities and EARS problems', () => {
    expect(msgs.some((m) => m.startsWith('ambiguity|1.3|') && m.includes('"fast"'))).toBe(true);
    expect(msgs.some((m) => m.startsWith('ears|1.3|'))).toBe(true);
    expect(msgs.some((m) => m.startsWith('structure|2|') && m.includes('no user story'))).toBe(true);
  });

  it('"as the person is used to it" is vague, and what something is used for is not', () => {
    const vague = (criterion: string) => vagueWords(criterion, 'en').map((v) => v.word);
    expect(vague('THE product SHALL write days and amounts as the person is used to.')).toEqual(['is used to']);
    expect(vague('THE product SHALL show the amounts as people are used to them')).toEqual(['are used to']);
    expect(vague('THE product SHALL show the key that is used to sign it')).toEqual([]);
    expect(vague('WHEN a code was used to sign in THEN THE product SHALL refuse it')).toEqual([]);
    expect(vagueWords('Das System MUSS Beträge in der gewohnten Form schreiben', 'de').map((v) => v.word)).toEqual(['gewohnten']);
    expect(vagueWords('Le système DOIT écrire les montants comme la personne en a l’habitude', 'fr').map((v) => v.word)).toEqual(['l’habitude']);
    expect(vagueWords('Le système DOIT afficher la forme habituelle', 'fr').map((v) => v.word)).toEqual(['habituelle']);
  });

  // A todo-list spec was told "Criterion 1.1 uses the vague term \"todo\"" for every criterion
  it('flags a TODO placeholder, not the word "todo" of a todo-list feature', () => {
    const todoApp = analyzeRequirements([
      '### Requirement 1: Add todos',
      '**User Story:** As a user, I want to add todos, so that I remember tasks.',
      '#### Acceptance Criteria',
      '1. WHEN the user adds a todo with a title THEN THE module SHALL store it as not done',
      '2. WHEN the user exports the list THEN THE module SHALL write TODO',
    ].join('\n'));
    const vague = todoApp.findings.filter((f) => f.category === 'ambiguity').map((f) => `${f.criterionId}|${f.message}`);
    expect(vague.some((m) => m.startsWith('1.1|'))).toBe(false);
    expect(vague.some((m) => m.startsWith('1.2|') && m.includes('"TODO"'))).toBe(true);
  });

  it('says of what is still open to decide it, and of an unfinished list to finish it', () => {
    const hint = (criterion: string) => analyzeRequirements(`### Requirement 1: Retire a twin\n#### Acceptance Criteria\n1. ${criterion}`).findings.find((f) => f.message.includes('vague term'))?.suggestion;
    for (const open of ['THE platform SHALL keep twins for ??? days', 'WHEN TBD THEN THE platform SHALL stop', 'THE platform SHALL stop, TODO', 'Das System MUSS die Frist nennen, die noch festzulegen ist', 'Le système DOIT afficher le délai à définir']) {
      expect(hint(open)).toBe('decide it, or write what is open and who decides it');
    }
    expect(hint('THE platform SHALL show names, places, etc.')).toBe('list every case explicitly');
  });

  describe('the words no test can check', () => {
    const said = (criterion: string) =>
      analyzeRequirements(`### Requirement 1: Retire a twin\n#### Acceptance Criteria\n1. ${criterion}`).findings.flatMap((f) => /uses the vague term "(.+)"\.$/.exec(f.message)?.[1] ?? []);

    it.each([
      ['THE platform SHALL store it as soon as possible', 'as soon as possible'],
      ['THE platform SHALL show relevant messages', 'relevant'],
      ['THE platform SHALL encrypt messages where applicable', 'where applicable'],
      ['THE platform SHALL, as far as practicable, keep the history', 'as far as practicable'],
      ['THE platform SHALL keep retired twins for ??? days', '???'],
      ['THE platform SHALL be faster than the old one', 'faster'],
      ['THE platform SHALL use less memory', 'use less'],
      ['THE platform SHALL never fail', 'never fail'],
      ['THE platform SHALL be available 100% of the time', '100% of the time'],
      ['THE platform SHALL answer within 5.', 'within 5'],
      ['WHEN a device is silent for 15 THEN THE platform SHALL show it as silent', 'for 15'],
      ['WENN ein Gerät ausfällt, MUSS das System die Daten so schnell wie möglich sichern', 'so schnell wie möglich'],
      ['WENN ein Gerät schweigt, MUSS das System nach 15 warnen', 'nach 15'],
      ['WENN eine Zahlung kommt, MUSS das System sie innerhalb von 5 annehmen', 'innerhalb von 5'],
      ['WENN ein Gerät schweigt, MUSS das System die Person warnen, spätestens nach 15.', 'nach 15'],
      ['Das System MUSS schneller antworten als heute', 'schneller'],
      ["QUAND un appareil se tait, le système DOIT avertir la personne en moins de 5", 'en moins de 5'],
      ["Le système DOIT chiffrer les messages dans la mesure du possible", 'dans la mesure du possible'],
    ])('names what is open in "%s"', (criterion, word) => {
      expect(said(criterion)).toEqual([word]);
    });

    it.each([
      'THE platform SHALL delete a retired twin after that many days',
      'WHILE the export runs THE platform SHALL show how many of the twins are written',
      'WHEN the user presses "Secure erase" THEN THE platform SHALL overwrite the file 3 times',
      'THE platform SHALL answer within 5 seconds, and within 1.5 minutes when the store is cold',
      'THE platform SHALL keep the records of the year for 2027',
      'IF the file has more rows than the limit THEN THE platform SHALL answer 413',
      'THE platform SHALL answer faster than 200 ms',
      'Das System MUSS zeigen, wie viele Geräte schweigen',
      'WENN die Person „Schnell löschen“ drückt, MUSS das System die Datei löschen',
      'WENN eine Zahlung kommt, MUSS das System sie nach 5 Versuchen verwerfen',
      'WENN eine Zahlung kommt, MUSS das System sie nach 5 min melden',
      'WENN der Nachtlauf endet, MUSS das System alle 5 prüfen',
      'THE platform SHALL show „Schnell löschen“, «rapide» and `fast` as they are written',
      'WHEN the clean-up of old trials starts at 23:00 THEN THE platform SHALL finish by 06:00',
      'THE platform SHALL clean up the folder of an export after 7 days',
      'WHEN a branch is behind THEN THE platform SHALL offer a fast-forward merge',
      'THE platform SHALL keep a many-to-many relation of rules and packs',
    ])('says nothing of "%s"', (criterion) => {
      expect(said(criterion)).toEqual([]);
    });
  });

  it('finds missing edge cases', () => {
    expect(msgs.some((m) => m.startsWith('missing-edge-case|1|') && m.includes('failure or timeout'))).toBe(true);
    expect(msgs.some((m) => m.startsWith('missing-edge-case|1|') && m.includes('empty state'))).toBe(true);
    expect(msgs.some((m) => m.startsWith('missing-edge-case|2|') && m.includes('without permission'))).toBe(true);
  });

  it('#1120: "SHALL record" shows no collection, and "when the time has passed" says what happens at a limit', () => {
    const edgeCases = (criterion: string) => analyzeRequirements(`# Requirements\n\n### Requirement 1: One\n\n#### Acceptance Criteria\n\n1. ${criterion}\n`).findings.filter((f) => f.category === 'missing-edge-case').map((f) => f.message);
    expect(edgeCases('IF no answer came when the maximum answer time has passed, THEN THE watch SHALL record a breach')).toEqual([]);
    expect(edgeCases('IF no answer came, THEN THE watch SHALL say so and records the time of the breach')).toEqual([]);
    expect(edgeCases('WHEN a person opens the page, THE watch SHALL show the records of the day')).toEqual([expect.stringContaining('empty state')]);
    // #1345: a criterion of a new product, "had no orders", was not seen as the empty state
    expect(edgeCases('THE watch SHALL show the records of the day\n2. IF the shop had no orders on the day, THEN THE watch SHALL show 0')).toEqual([]);
    expect(edgeCases('WHEN a person opens the page, THE watch SHALL answer within the maximum time')).toEqual([expect.stringContaining('names a limit')]);
  });

  it('#1112: the words of an address are not the words of a criterion', () => {
    const found = (words: string) => analyzeRequirements(`# Requirements\n\n### Requirement 1: One\n\n#### Acceptance Criteria\n\n1. WHEN a cashier presses Total THEN THE till SHALL show the sum ${words}\n2. IF a price is missing THEN THE till SHALL say so\n`).findings.filter((f) => f.criterionId === '1.1' || f.category === 'missing-edge-case').map((f) => f.message);
    for (const words of [
      'as in [ALP-3](https://app.example.test/o/shop/specs/ALP/items/ALP-3)',
      'as in [the sketch](../quick-login/list.md#fast-search "Two of them")',
      'as in [the sketch](<../quick login/list.md>), see https://example.test/records/quickly and www.example.test/search',
    ]) expect(found(words)).toEqual([]);
    // the words of the link itself are
    expect(found('of the [items](https://example.test/a)')).toEqual([expect.stringContaining('empty state')]);
    expect(found('[quickly](https://example.test/a)')).toEqual([expect.stringContaining('vague term "quickly"')]);
  });

  it('#1111: a field left out and an end before its start are invalid input, and what a thing names is none', () => {
    const input = (...criteria: string[]) => analyzeRequirements(`# Requirements\n\n### Requirement 1: One\n\n#### Acceptance Criteria\n\n${criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n`).findings.filter((f) => f.message.includes('invalid, empty')).length;
    const enters = 'WHEN a person enters a freeze THEN THE calendar SHALL record it';
    expect(input(enters)).toBe(1);
    expect(input(enters, 'IF a freeze is saved without a start or without an end THEN THE calendar SHALL refuse it')).toBe(0);
    expect(input(enters, 'IF the end of a freeze is before its start THEN THE calendar SHALL refuse it')).toBe(0);
    // who may not do it is another case, and a result without a delay is none
    expect(input(enters, 'IF a person without a release manager role enters a freeze THEN THE calendar SHALL refuse it')).toBe(1);
    expect(input(enters, 'THE calendar SHALL show the freeze without any delay')).toBe(1);
    expect(input('WHEN a manager confirms a freeze that names a region THEN THE calendar SHALL block the scope it names')).toBe(0);
    expect(input('WHEN a person fills in the names of the guests THEN THE calendar SHALL show them')).toBe(1);
  });

  it('#1111: a list of states with commas is no second name of the system', () => {
    const { findings } = analyzeRequirements('# Requirements\n\n### Requirement 1: One\n\n#### Acceptance Criteria\n\n1. WHEN a manager agrees THEN THE Change calendar SHALL say so\n2. WHILE it is "Waiting", "Refused" or "Cancelled" THE Change calendar SHALL NOT allow a deployment\n');
    expect(findings.filter((f) => f.message.includes('different ways'))).toEqual([]);
  });

  it('#1121: a second requirement of the template is not called a copy of the first', () => {
    const same = (criterion: string) => analyzeRequirements(`# Requirements\n\n### Requirement 1: One\n\n#### Acceptance Criteria\n\n1. ${criterion}\n\n### Requirement 2: Two\n\n#### Acceptance Criteria\n\n1. ${criterion}\n`).findings.map((f) => f.message).filter((m) => m.includes('say the same thing'));
    expect(same('WHEN <trigger> THEN THE <system> SHALL <response>')).toEqual([]);
    expect(same('WHEN the water is off THEN THE town SHALL say so')).toEqual(['Criteria 1.1 and 2.1 say the same thing.']);
  });

  it('takes nothing from the words of a template that nobody filled in', () => {
    const template = builtInTemplate('spec-requirements');
    expect(template).toContain('As a <role>');
    const edgeCases = (markdown: string) => analyzeRequirements(markdown).findings.filter((f) => f.category === 'missing-edge-case').map((f) => f.message);
    expect(edgeCases(template)).toEqual([]);
    expect(edgeCases(template.replaceAll('<role>', 'administrator'))).toContainEqual(expect.stringContaining('access rights'));
  });

  it('sorts errors first and numbers findings', () => {
    expect(a.findings[0]!.severity).toBe('error');
    expect(a.findings.map((f) => f.id)).toEqual(a.findings.map((_, i) => `F${i + 1}`));
    expect(a.counts.inconsistency).toBeGreaterThanOrEqual(3);
  });

  it('is clean for a good document', () => {
    const good = analyzeRequirements(`# Requirements Document: Notes

## Introduction

Personal notes.

## Requirements

### Requirement 1: Save a note

**User Story:** As a writer, I want to save a note, so that I keep it

#### Acceptance Criteria

1. WHEN the writer presses Save THEN THE system SHALL store the note on disk within 500 ms
2. IF writing to disk fails THEN THE system SHALL show a retry button that keeps the note in memory
`);
    expect(good.findings).toEqual([]);
    expect(formatRequirementsAnalysis(good)).toContain('No problems found.');
  });

  it('reports an empty document', () => {
    expect(analyzeRequirements('').findings.some((f) => f.message.startsWith('No requirements found'))).toBe(true);
  });

  it('builds the agent prompt with the findings', () => {
    const p = buildAnalyzeRequirementsPrompt({ specName: 'uploads', requirementsPath: '.nexgile/specs/uploads/requirements.md', analysis: a });
    expect(p).toContain('Missing edge cases');
    expect(p).toContain('Do not edit requirements.md yet');
    expect(p).toContain('different limits');
  });
});

describe('words that only look like what the analysis asks about', () => {
  const doc = (title: string, note: string, ...criteria: string[]) =>
    `# Requirements Document: x\n\n## Introduction\n\nA text.\n\n## Requirements\n\n### Requirement 1: ${title}\n\n**User Story:** As a subscriber, I want ${title.toLowerCase()}, so that I keep my number\n\n${note}\n\n#### Acceptance Criteria\n\n${criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n`;
  const messages = (markdown: string) => analyzeRequirements(markdown).findings.map((f) => f.message);
  const refusal = 'IF the contract is paused already THEN THE system SHALL refuse the pause';

  it('more words that no test can measure, and the same words where they name a thing', () => {
    const words = (response: string) => messages(doc('Write a notice', '', `WHEN a device is late THEN THE system SHALL ${response}`, refusal)).map((m) => /uses the vague term "(.+)"\.$/.exec(m)?.[1] ?? m);
    expect(words('tell the supplier in good time')).toEqual(['in good time']);
    expect(words('minimise the work of the supplier')).toEqual(['minimise']);
    expect(words('minimize the window')).toEqual([]);
    expect(words('look at about 20 devices')).toEqual(['about']);
    expect(words('look at the contract regularly')).toEqual(['regularly']);
    expect(words('behave like the old system')).toEqual(['like the old system']);
    expect(words('keep the notice as short as possible')).toEqual(['as short as possible']);
    expect(words('clear the counter')).toEqual([]);
  });

  it('the name of a file that a criterion rests on is no word of the criterion', () => {
    expect(messages(doc('Retire a twin', '', 'WHEN an engineer retires a twin THEN THE system SHALL ask for a reason. Source: Retiring a device: what support does.html, section "Search results".', refusal))).toEqual([]);
    expect(messages(doc('Retire a twin', '', 'WHEN an engineer retires a twin THEN THE system SHALL ask for a reason (Source: Fast search (2026).pdf, Errors and email)', refusal))).toEqual([]);
    expect(messages(doc('Eine Stilllegung', '', 'WHEN an engineer retires a twin THEN THE system SHALL ask for a reason. Quelle: Schnelle Suche.pdf', refusal))).toEqual([]);
    expect(messages(doc('Retire a twin', '', 'WHEN an engineer retires a twin THEN THE system SHALL leave its history unchanged', refusal))).toEqual([]);
    // the word itself is read as any other
    expect(messages(doc('Retire a twin', '', 'WHEN an engineer retires a twin THEN THE system SHALL show the source: a fast answer', refusal))).toEqual(['Criterion 1.1 uses the vague term "fast".']);
  });

  it("a person's request, a private customer and one work item need no failure, permission or empty state", () => {
    expect(
      messages(doc('Pause a contract', "It rests on the work item's purpose (Source: TEL-11).", 'WHEN a private customer asks for a pause THEN THE system SHALL start it 24 hours after the request', refusal)),
    ).toEqual([]);
    expect(messages(doc('Pause a contract', '', 'WHEN a customer asks for a pause THEN THE system SHALL send an API request to the partner network', refusal))).toEqual([
      'Requirement 1 depends on I/O (network, storage or another service) but no criterion covers a failure or timeout.',
    ]);
    expect(messages(doc('See my pauses', '', 'WHEN a customer opens the page THEN THE system SHALL show the items of the last year', refusal))).toEqual(['Requirement 1 shows a collection but no criterion covers the empty state.']);
  });

  it('#1112: one item of an order, an amount of money and a bank account need no empty state, input or permission', () => {
    const blocked = 'IF the gift card is blocked THEN THE shop SHALL keep the amount';
    expect(messages(doc('Return value to a gift card', 'The value that the gift card paid goes back.', 'WHEN an item of an order is returned THEN THE shop SHALL return its value to the gift card', 'THE shop SHALL NOT return the value of a gift card to a bank account', blocked))).toEqual([]);
    expect(messages(doc('Buy a gift card', '', 'WHEN a customer chooses the value of a gift card THEN THE shop SHALL show the price', blocked))).toEqual([
      'Requirement 1 takes user input but no criterion says what happens with invalid, empty or oversized input.',
    ]);
    // a code that belongs to nothing is the wrong input; one that belongs to somebody else is a question of rights
    const enters = 'WHEN a customer enters the code of a gift card THEN THE shop SHALL show its balance';
    expect(messages(doc('See the balance', '', enters, 'IF the code does not belong to a gift card THEN THE shop SHALL refuse it'))).toEqual([]);
    expect(messages(doc('See the balance', '', enters, 'IF the card does not belong to them THEN THE shop SHALL ask again'))).toEqual([
      'Requirement 1 takes user input but no criterion says what happens with invalid, empty or oversized input.',
    ]);
    const other = (...criteria: string[]) => analyzeRequirements(`### ${criteria[0]}\n\n#### Akzeptanzkriterien\n\n${criteria.slice(1).map((c, i) => `${i + 1}. ${c}`).join('\n')}\n`).findings.filter((f) => f.category === 'missing-edge-case' && f.severity === 'warning').map((f) => f.message);
    expect(other('Anforderung 1: Auszahlen', 'WENN der Betrag feststeht, MUSS der Laden ihn auf das Bankkonto überweisen')).toEqual([]);
    expect(other('Anforderung 1: Konto', 'WENN der Betrag feststeht, MUSS der Laden ihn im Konto des Kunden zeigen')).toEqual(['Requirement 1 involves access rights but no criterion covers a user without permission.']);
    expect(other('Exigence 1: Verser', 'QUAND le montant est connu, le magasin DOIT le verser sur le compte bancaire du client')).toEqual([]);
  });

  it('a contract that is not theirs covers the person without the right to it', () => {
    const owner = 'WHEN the owner of a contract asks for a pause THEN THE system SHALL record it';
    expect(messages(doc('Pause a contract', '', owner, refusal))).toEqual(['Requirement 1 involves access rights but no criterion covers a user without permission.']);
    for (const other of ['IF a customer asks to pause a contract that is not theirs THEN THE system SHALL refuse it', 'IF the contract belongs to another customer THEN THE system SHALL refuse the pause'])
      expect([other, messages(doc('Pause a contract', '', owner, other))]).toEqual([other, []]);
  });

  it('a limit is covered by what is refused past it, and by the limits of another requirement', () => {
    const beyond = 'Requirement 1 names a limit or quantity but no criterion says what happens at or beyond it.';
    const most = 'THE system SHALL allow at most 2 pauses a year';
    expect(messages(doc('How often', '', most, refusal))).toEqual([beyond]);
    expect(messages(doc('How often', '', most, 'IF a contract has had 2 pauses in a year THEN THE system SHALL refuse a third pause'))).toEqual([]);
    expect(messages(doc('How often', '', most, 'IF a contract is paused THEN THE system SHALL refuse the second pause'))).toEqual([]);
    expect(messages(doc('How often', '', 'THE system SHALL limit how often one caller may ask: at most 60 times an hour', 'IF a caller asks more often than this limit THEN THE system SHALL refuse further questions'))).toEqual([]);
    // a refusal of something else says nothing of the limit
    expect(messages(doc('How often', '', most, 'IF a contract has ended THEN THE system SHALL refuse a pause'))).toEqual([beyond]);
    expect(messages(doc('At the counter', '', 'WHEN a cashier enters a pause THEN THE system SHALL apply the same checks and limits as for a pause asked for in the app', refusal))).toEqual([]);
    expect(messages(doc('At the counter', '', 'WHEN a cashier enters a pause THEN THE system SHALL apply the limits', refusal))).toEqual([
      'Requirement 1 takes user input but no criterion says what happens with invalid, empty or oversized input.',
      beyond,
    ]);
    const german = (...criteria: string[]) =>
      messages(`---\nlanguage: de\n---\n# Anforderungsdokument: x\n\n## Anforderungen\n\n### Anforderung 1: Wie oft\n\n**User Story:** Als Kunde möchte ich pausieren, damit ich nichts bezahle\n\n#### Akzeptanzkriterien\n\n${criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n`).filter((m) => m.includes('limit'));
    expect(german('DAS System MUSS höchstens zwei Pausen im Jahr erlauben')).toEqual([beyond]);
    expect(german('DAS System MUSS höchstens 60 Fragen in der Stunde erlauben', 'WENN ein Anrufer häufiger als erlaubt fragt, DANN MUSS das System die Frage ablehnen')).toEqual([]);
    expect(german('DAS System MUSS höchstens zwei Pausen im Jahr erlauben', 'FALLS ein Vertrag schon zweimal pausierte, DANN MUSS das System eine dritte Pause in diesem Jahr ablehnen')).toEqual([]);
  });

  it('"often" is vague, "how often" and "more often than" are not', () => {
    const vague = (text: string) => messages(doc('Ask', '', text, refusal)).filter((m) => m.includes('vague'));
    expect(vague('THE system SHALL often write a report')).toEqual(['Criterion 1.1 uses the vague term "often".']);
    expect(vague('THE system SHALL limit how often one caller may ask to 60 times an hour')).toEqual([]);
    expect(vague('WHEN a caller asks more often than allowed THEN THE system SHALL refuse the question')).toEqual([]);
  });

  it('"support" is vague as what a system does, not as the name of a team', () => {
    const vague = (text: string) => messages(doc('Pause a contract', '', text, refusal)).filter((m) => m.includes('vague'));
    expect(vague('WHEN a pause cannot end THEN THE system SHALL notify the support team')).toEqual([]);
    expect(vague('WHEN a member of customer support opens a contract THEN THE system SHALL show the end date')).toEqual([]);
    expect(vague('WHEN a pause cannot end THEN THE system SHALL tell the customer to contact support')).toEqual([]);
    expect(vague('WHEN somebody tries to open a retired twin THEN THE system SHALL answer 409')).toEqual([]);
    expect(vague('THE system SHALL support pauses')).toEqual(['Criterion 1.1 uses the vague term "support".']);
    expect(vague('WHEN the support team opens a contract THEN THE system SHALL support pauses')).toEqual(['Criterion 1.1 uses the vague term "support".']);
  });
});

describe('criteria that belong together are no contradiction', () => {
  const pairs: Array<[string, SpecLanguage, string, string]> = [
    ['valid, and not valid', 'en', 'WHEN the card of the customer is valid THEN THE shop SHALL take the payment', 'WHEN the card of the customer is not valid THEN THE shop SHALL NOT take the payment'],
    ['another word in each', 'en', 'WHEN a subscriber is stored before the resync, its ID is in the supplied list and its stored record differs from the supplied record in a field other than state THEN THE store SHALL count the subscriber', 'WHEN a subscriber is stored before the resync, its ID is in the supplied list and its stored record equals the supplied record in every field other than state THEN THE store SHALL NOT count the subscriber'],
    ['the "not" at another word', 'en', 'WHEN a subscriber is in the list and is not stored THEN THE store SHALL add the subscriber', 'WHEN a subscriber is not in the list and is stored THEN THE store SHALL NOT add the subscriber'],
    ['two limits, one for each case', 'en', 'WHEN the answer for the start page of a signed-in customer is stored THEN THE shop SHALL answer within 1 s', "WHEN the answer for the start page of a signed-in customer isn't stored THEN THE shop SHALL answer within 5 s"],
    ['in German', 'de', 'WENN die Karte des Kunden an der Kasse gültig ist DANN MUSS DER Shop die Zahlung annehmen', 'WENN die Karte des Kunden an der Kasse nicht gültig ist DANN DARF DER Shop die Zahlung NICHT annehmen'],
  ];
  for (const [name, language, a, b] of pairs) it(name, () => expect(compareCriteria(a, b, language)).toBeNull());

  it('the same condition in other words, or with one word more, still is', () => {
    const refund = 'THEN THE shop SHALL refund the payment';
    const keep = 'THEN THE shop SHALL NOT refund the payment';
    expect(compareCriteria(`WHEN a customer cancels an order ${refund}`, `WHEN the customer cancels the order ${keep}`)).toBe('contradiction');
    expect(compareCriteria(`WHEN a customer cancels an order ${refund}`, `WHEN a customer cancels an order online ${keep}`)).toBe('contradiction');
    expect(compareCriteria(`WHEN an order is not paid and not sent ${refund}`, `WHEN an order is not sent and not paid ${keep}`)).toBe('contradiction');
  });
});

describe('criteria in the English form that say the rest in another language', () => {
  const doc = (criteria: string[], story = '作为会员，我想用团购券下单，以便省钱') =>
    analyzeRequirements(['# Requirements Document: 团购券', '', '## Introduction', '', '三人成团。', '', '### Requirement 1: 下单', '', `**User Story:** ${story}`, '', '#### Acceptance Criteria', '', ...criteria.map((c, i) => `${i + 1}. ${c}`)].join('\n'));
  const said = (criteria: string[], story?: string) => doc(criteria, story).findings.filter((f) => f.category !== 'missing-edge-case').map((f) => f.message);

  it('different criteria are not the same because no word is from A to Z', () => {
    expect(
      said([
        'WHEN 会员提交订单 THEN THE 商城系统 SHALL 保存订单',
        'WHEN 会员取消订单 THEN THE 商城系统 SHALL 退还库存',
        'IF 订单金额低于 100.00 元 THEN THE 商城系统 SHALL 拒绝使用团购券',
        'IF 订单金额低于 100.00 元 THEN THE 商城系统 SHALL 显示还差多少元',
        'WHILE 团未满 THE 商城系统 SHALL 保持订单为待发货',
      ]),
    ).toEqual([]);
    expect(compareCriteria('WHEN покупатель отменяет заказ THEN THE магазин SHALL вернуть деньги', 'WHEN покупатель платит THEN THE магазин SHALL отправить чек')).toBeNull();
  });

  it('the same, a contradiction and a near copy are found', () => {
    const refund = 'WHEN 会员取消订单 THEN THE 商城系统 SHALL 退还订单使用的积分';
    expect(compareCriteria(refund, refund.replace('积分', '积分。'))).toBe('same');
    expect(compareCriteria(refund, refund.replace('SHALL', 'SHALL NOT'))).toBe('contradiction');
    expect(compareCriteria(refund, `${refund}数`)).toBe('merge');
    expect(compareCriteria(refund, refund.replace('会员取消订单', '会员未取消订单').replace('SHALL', 'SHALL NOT'))).toBeNull();
    const cancel = 'WHEN покупатель отменяет заказ THEN THE магазин SHALL вернуть деньги';
    expect(compareCriteria(cancel, cancel.replace('SHALL', 'SHALL NOT'))).toBe('contradiction');
  });

  it('a user story in Chinese is not told to be in the English form, an English one is', () => {
    expect(said(['WHEN 会员提交订单 THEN THE 商城系统 SHALL 保存订单']).some((m) => m.includes('user story'))).toBe(false);
    expect(said(['WHEN 会员提交订单 THEN THE 商城系统 SHALL 保存订单'], 'Buy with friends').some((m) => m.includes('user story is not in the "As a'))).toBe(true);
  });
});

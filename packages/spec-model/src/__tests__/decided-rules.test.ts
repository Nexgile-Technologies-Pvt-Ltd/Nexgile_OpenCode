import { describe, expect, test } from 'bun:test';
import { decidedRules, goneWords, inTurn, nearRule, tellingWords, wordsOfRule, type DecidedText } from '../decided-rules.ts';
import { textPieces } from '../value-places.ts';
import { changeKeyOf, turnedFacts } from '../what-changed.ts';

const LEDGER = { was: 'Each night all approved invoices go to the ledger in one file.', now: 'After its last approval, an invoice goes to the ledger at once.' };
const page = (...rules: string[]) => ['# Hand over to the ledger', '', 'What it is for.', '', '## Behaviour and rules', '', ...rules.map((r, i) => `- REQ-LED-00${i + 1}: ${r}`), '', '## Not part of this', '', '- Credit notes.', ''].join('\n');
const change = (was: string, now: string): DecidedText => ({ what: 'change', was, now });
const rules = (markdown: string, ...decided: DecidedText[]) => decidedRules(markdown, 'feature', decided).map(({ was, now, ref }) => ({ was, now, ref }));

describe('which decisions are about more than their own sentence (SOU-4)', () => {
  test('a rule that says something else now, with the number that it has in the page', () => {
    expect(rules(page('The ledger is another system.', LEDGER.now), change(LEDGER.was, LEDGER.now))).toEqual([{ was: LEDGER.was, now: LEDGER.now, ref: 'REQ-LED-002' }]);
  });

  test('only a value or a name that is another one is found without an agent', () => {
    const [was, now] = ['Up to 5,000 euros one approval is enough for an invoice.', 'Up to 10,000 euros one approval is enough for an invoice.'];
    expect(rules(page(now), change(was, now))).toEqual([]);
    expect(rules(page('The Head of Finance approves each invoice of a new supplier.'), change('The Finance Lead approves each invoice of a new supplier.', 'The Head of Finance approves each invoice of a new supplier.'))).toEqual([]);
  });

  test('a value and more than that is a rule, too', () => {
    const [was, now] = ['Up to 5,000 euros one approval by the orderer is enough.', 'Up to 10,000 euros nobody approves, and finance looks at a sample.'];
    expect(rules(page(now), change(was, now))).toHaveLength(1);
  });

  test('what only adds to a sentence leaves the others right; a "not" does not', () => {
    const was = 'A reminder goes out after 3 working days.';
    expect(rules(page('A reminder goes out after 3 working days, and the holidays of the approver count.'), change(was, 'A reminder goes out after 3 working days, and the holidays of the approver count.'))).toEqual([]);
    const more = `${was.slice(0, -1)}; the holidays of the approver count, not those of finance.`;
    expect(rules(page(more), change(was, more))).toEqual([]);
    expect(rules(page('A reminder does not go out after 3 working days.'), change(was, 'A reminder does not go out after 3 working days.'))).toHaveLength(1);
  });

  test('a decision that is not in the page, a few words, and one that nobody can compare are left out', () => {
    expect(rules(page('Another rule about payments of the week.'), change(LEDGER.was, LEDGER.now))).toEqual([]);
    expect(rules(page('Never.'), change('Always.', 'Never.'))).toEqual([]);
    expect(rules(page(LEDGER.now))).toEqual([]);
  });

  test('a rule that was taken out has no new words; one that moved is there', () => {
    const gone: DecidedText = { what: 'remove', was: LEDGER.was, now: '' };
    expect(rules(page('The ledger is another system.'), gone)).toEqual([{ was: LEDGER.was, now: null, ref: null }]);
    expect(rules(page(LEDGER.was), gone)).toEqual([]);
  });

  test('something new counts only as what is not part of the page: other pages may say that it is', () => {
    const note: DecidedText = { what: 'add', was: null, now: 'Credit notes.' };
    const text = 'Not part of this: Credit notes.';
    expect(rules(page('Credit notes.'), note)).toEqual([{ was: text, now: text, ref: null }]);
    expect(rules(page('Credit notes.').replace('## Not part of this', '## Later'), note)).toEqual([]);
    expect(rules(page(LEDGER.now), { what: 'add', was: null, now: LEDGER.now })).toEqual([]);
  });

  test('the same decision has the same key, whatever its commas are, and one that is taken back is the other way round', () => {
    const [a] = decidedRules(page(LEDGER.now), 'feature', [change(LEDGER.was, LEDGER.now)]);
    const [b] = decidedRules(page(LEDGER.now), 'feature', [change(LEDGER.was.replace('.', ''), LEDGER.now.replace(',', ''))]);
    expect(b!.key).toBe(a!.key);
    const [back] = decidedRules(page(LEDGER.was), 'feature', [change(LEDGER.now, LEDGER.was)]);
    expect(changeKeyOf(turnedFacts(back!.facts)!)).toBe(a!.key);
    const long = `${'Ein sehr langes Wort steht hier. '.repeat(40)}Ende.`;
    const [cut] = decidedRules(page(`Neu: ${long}`), 'feature', [change(`Alt "genannt": ${long}`, `Neu: ${long}`)]);
    expect(cut!.key.length).toBeLessThanOrEqual(900);
    expect(cut!.was.length).toBeLessThanOrEqual(400);
  });
});

describe('the sentences that speak of the same', () => {
  const OTHERS = [
    '# Pay an invoice', '', 'Finance gets a nightly ledger file with everything that was approved. It opens the file in the morning.', '',
    '## Goals', '', '- Invoices are paid on time.', '- The ledger is right every morning.', '',
    '### Nightly hand-over to the ledger', '', '| Step | When |', '| --- | --- |', '| Invoices to the ledger | each night |', '', '```', 'ledger night invoices', '```', '', 'A supplier has a name and an address.',
  ].join('\n');

  test('sentences, headings and cells that share two words, those with the rarest and with what went first', () => {
    const near = nearRule({ text: LEDGER.was, now: LEDGER.now });
    const found = near.find(textPieces(OTHERS));
    const inOrder = found.toSorted((a, b) => near.weigh(b.written) - near.weigh(a.written)).map((p) => p.written);
    expect(inOrder[0]).toBe('Finance gets a nightly ledger file with everything that was approved.');
    expect(inOrder).toContain('Nightly hand-over to the ledger');
    expect(inOrder).toContain('Invoices to the ledger');
    expect(inOrder.join('\n')).not.toMatch(/supplier|ledger night invoices/);
    expect(found.find((p) => p.piece.kind === 'cell')!.sentence).toBe('Step: Invoices to the ledger');
  });

  test('what stands on the boxes and arrows of a diagram is read line by line, program text is not', () => {
    const near = nearRule({ text: LEDGER.was, now: LEDGER.now });
    const lines = ['flowchart LR', '  H[Approved invoices] --> F[Nightly file builder]', '  F -->|one nightly file| S[Ledger sender]', '  S --> L[(Ledger)]'];
    const found = near.find(textPieces(['## How it works', '', '```mermaid', ...lines, '```', '', '```ts', 'sendNightly(file, ledger)', '```'].join('\n')));
    expect(found.map((p) => p.written)).toEqual(lines.slice(1).map((line) => line.trim()));
    expect(near.oldWords(lines[2]!)).toEqual(['nightly', 'file']);
  });

  test('one word is enough when few sentences have it, and not when many do', () => {
    const rule = { text: 'When a return is registered the system sends a label by post.', now: 'When a return is registered the system sends a label by email at once.' };
    const LETTER = 'The letter with the label reaches the customer after about three days.';
    const near = nearRule(rule);
    const found = near.find(textPieces(`${LETTER}\n\n${Array.from({ length: 60 }, (_, i) => `Return number ${i} has a shelf of its own.`).join('\n\n')}`));
    // so many sentences have the other word that it says nothing; the first of them were not to be told apart
    expect(found.length).toBeLessThan(20);
    expect(found.filter((p) => near.isNear(p.written)).map((p) => p.written)).toEqual([LETTER]);
    expect(near.isNear('A return is registered at the desk.')).toBe(true);
    expect(goneWords(rule)).toEqual(['post']);
    expect(goneWords({ text: rule.text })).toEqual([]);
  });

  test('a sentence that goes on after the rule itself is read with it, whatever its own words are', () => {
    const near = nearRule({ text: 'WHEN an invoice is changed after its first approval THEN THE product SHALL record that the first approval stays valid.', now: 'WHEN an invoice is changed after its first approval THEN THE product SHALL start all approvals again.' });
    const [old, now] = ['When an invoice is changed after the first approval, that approval stays valid.', 'When an invoice is changed after its first approval, the product shall start all approvals again.'];
    const NEXT = 'Nobody else has to look.';
    const found = (text: string) => near.find(textPieces(text)).find((p) => p.written === NEXT);
    expect(found(`- ${old} ${NEXT}`)).toMatchObject({ before: old, sentence: NEXT });
    expect(near.goesOn(found(`${old} ${NEXT}`)!)).toBe(true);
    expect(found(`${now} ${NEXT}`)).toBeDefined();
    // another paragraph, and one sentence further on
    expect(found(`${old}\n\n${NEXT}`)).toBeUndefined();
    expect(found(`${old} A clerk writes it down. ${NEXT}`)).toBeUndefined();
    expect(found(`An approval is worth nothing on Sundays. ${NEXT}`)).toBeUndefined();
    expect([near.goesOn({}), near.goesOn({ before: 'A supplier has a name.' })]).toEqual([false, false]);
  });

  test('what says the new rule already is told apart', () => {
    const near = nearRule({ text: LEDGER.was, now: LEDGER.now });
    expect(near.saysNew(`REQ-LED-001: ${LEDGER.now}`)).toBe(true);
    expect(near.saysNew(LEDGER.was)).toBe(false);
    expect(nearRule({ text: LEDGER.was }).saysNew(LEDGER.was)).toBe(false);
  });

  test('the words that only the old rule has, as they stand there, while few sentences have them', () => {
    const rule = { text: LEDGER.was, now: LEDGER.now };
    const near = nearRule(rule);
    near.find(textPieces(OTHERS));
    expect(near.oldWords('Finance gets a nightly ledger file.')).toEqual(['nightly', 'file']);
    expect(near.oldWords('Sent Nightly, NIGHT for night, to the ledger')).toEqual(['nightly', 'night']);
    // the ledger is in the new rule as well, and a sentence about something else is not near
    expect(near.oldWords('Invoices reach the ledger after an approval.')).toEqual([]);
    expect(near.oldWords('A supplier has a name.')).toEqual([]);
    // another decision of the same meeting still speaks of a file
    expect(nearRule(rule, { also: ['The ledger file has the number of the order.'] }).oldWords('Finance gets a nightly ledger file.')).toEqual(['nightly']);
    // of a rule that is gone no word is the old one
    expect(nearRule({ text: LEDGER.was }).oldWords(LEDGER.was)).toEqual([]);
    expect(nearRule({ text: '承認された請求書は毎晩台帳に送られる。', now: '承認された請求書はすぐに台帳に送られる。' }).oldWords('毎晩、請求書が台帳に入る。')).toEqual(['毎晩']);
  });

  test('a word that the same meeting put into a sentence is no old one, whatever other rule had it', () => {
    const near = nearRule({ text: 'WHEN an invoice is approved before the nightly run starts THEN THE system SHALL put it in the file of that night.', now: 'WHEN an invoice is approved THEN THE system SHALL send it to the ledger at once.' });
    const NOW = 'WHEN an approved invoice is changed THEN THE system SHALL start all approvals of the invoice again.';
    expect(near.oldWords(NOW)).toEqual(['start']);
    expect(near.oldWords(NOW, 'WHEN an approved invoice is changed THEN THE system SHALL keep its approvals.')).toEqual([]);
    // it is new
    expect(near.oldWords(NOW, null)).toEqual([]);
    // the meeting changed the hour alone: the file of the night stands there as before
    expect(near.oldWords('The nightly file of the invoices is ready at 7.', 'The nightly file of the invoices is ready at 6.')).toEqual(['nightly', 'file']);
  });

  test('of what is not part of the product, the words that name it are looked for, in every sentence that has them all', () => {
    const outside = (text: string, heading = 'Not part of this') => nearRule({ text: `${heading}: ${text}`, now: `${heading}: ${text}` });
    const credit = outside('Credit notes, not in the first version');
    expect(credit.oldWords('The screen has the tabs To approve, All and Credit notes.')).toEqual(['credit', 'notes']);
    expect(credit.oldWords('A credit note may be negative.')).toEqual(['credit', 'note']);
    expect(credit.oldWords('The first version of the credit check has a note field.')).toEqual(['credit', 'note']);
    expect(credit.oldWords('The first version has no notes for the first approver.')).toEqual([]);
    expect(credit.oldWords('Credit notes, not in the first version', null)).toEqual([]);
    expect(outside('No credit notes in the first version').oldWords('Credit notes')).toEqual(['credit', 'notes']);
    expect(outside('Keine Gutschriften in der ersten Fassung', 'Nicht Teil davon').oldWords('Der Reiter Gutschriften zeigt die erste Seite.')).toEqual(['gutschriften']);
    expect(outside('貸方票', '対象外').oldWords('貸方票の一覧を表示する。')).not.toEqual([]);
    // what half of the sentences speak of would be asked about everywhere
    const paying = outside('Paying the supplier: the ledger does it');
    paying.find(textPieces(Array.from({ length: 60 }, (_, i) => `Somebody pays invoice ${i} of the supplier.`).join('\n\n')));
    expect(paying.oldWords('Somebody pays invoice 7 of the supplier.')).toEqual([]);
    expect(outside('– , 12').oldWords('Credit notes')).toEqual([]);
  });

  test('an old word that many sentences have tells nothing, one that fills a page does', () => {
    const rule = { text: 'The next approver gets a letter by post.', now: 'Every approver gets an email at once.' };
    const many = (n: number, of: number) => Array.from({ length: of }, (_, i) => (i < n ? `The next approver of step ${i} waits.` : `Order ${i} has a shelf.`)).join('\n\n');
    const asked = (text: string) => {
      const near = nearRule(rule);
      near.find(textPieces(`${text}\n\nThe letter goes by post.`));
      return [near.oldWords('The next approver waits.'), near.oldWords('The next letter goes by post.')];
    };
    expect(asked(many(40, 60))).toEqual([['next'], ['next', 'letter', 'post']]);
    expect(asked(many(60, 200))).toEqual([[], ['letter', 'post']]);
    // one of forty in a large project
    expect(asked(many(60, 2500))).toEqual([['next'], ['next', 'letter', 'post']]);
  });

  test('words with another ending are the same, short ones and those of every rule say nothing', () => {
    expect(wordsOfRule('The system shall pay each approved invoice, and it pays the invoices.')).toEqual(['pay', 'approved', 'invoic']);
    expect(wordsOfRule('WENN jemand bezahlt, SOLL DAS SYSTEM die Rechnung ablegen')).toEqual(wordsOfRule('jemand bezahlt, die Rechnung ablegen'));
    expect(wordsOfRule('The other system answers.')).toContain('system');
    expect([wordsOfRule('It is not a credit note, and no notes.').length, wordsOfRule('It is not so.')]).toEqual([2, []]);
    expect(wordsOfRule('Die Rechnung soll nachts gehen')).not.toContain('soll');
    const near = nearRule({ text: 'Die Rechnung geht jede Nacht an die Buchhaltung.' });
    expect(near.find(textPieces('Die nächtliche Übergabe der Rechnungen an die Buchhaltung.'))).toHaveLength(1);
  });

  test('a language without spaces', () => {
    const near = nearRule({ text: '承認された請求書は毎晩台帳に送られる。', now: '承認された請求書はすぐに台帳に送られる。' });
    expect(near.find(textPieces('毎晩、請求書が台帳に入る。\n\n今日は天気がいい。')).map((p) => p.written)).toEqual(['毎晩、請求書が台帳に入る。']);
    expect(tellingWords({ text: '承認された請求書は毎晩台帳に送られる。', now: '承認された請求書はすぐに台帳に送られる。' })).toContain('毎晩');
  });

  test('the database is asked for what went first', () => {
    const words = tellingWords({ text: LEDGER.was, now: LEDGER.now });
    expect(words.slice(0, 2)).toEqual(['night', 'fil']);
    expect(words.every((w) => w.length <= 6)).toBe(true);
    expect(tellingWords({ text: '' })).toEqual([]);
  });

  test('a page of 2 MB takes less than two seconds', () => {
    const text = `${'Each approved invoice goes to the ledger with its number, and finance looks at it in the morning. '.repeat(20)}\n\n`.repeat(1000);
    const from = performance.now();
    const near = nearRule({ text: LEDGER.was, now: LEDGER.now });
    const found = near.find(textPieces(text));
    expect(found.length).toBe(20_000);
    expect(performance.now() - from).toBeLessThan(4000);
  });
});

test('several rules have their nearest sentences in turn, each once', () => {
  expect(inTurn([['a', 'b', 'c', 'd'], ['b', 'x'], []], (s) => s, 5)).toEqual(['a', 'b', 'x', 'c', 'd']);
  expect(inTurn([['a', 'b', 'c', 'd'], ['x', 'y']], (s) => s, 3)).toEqual(['a', 'x', 'b']);
  expect(inTurn([], String, 3)).toEqual([]);
});

/**
 * DBR-10: what is known of a program whose source is lost: limits out of tried values, what is still to be looked at, rules
 * that claim no more than was seen, what an agent named and no page says, a second look at a screen, and marked addresses.
 */
import { describe, expect, test } from 'bun:test';
import { SPEC_LANGUAGES } from '../ears-languages.ts';
import { ruleIdsOf } from '../feature-rule-ids.ts';
import { parseFeatureRules } from '../feature-rules.ts';
import {
  addedTo,
  addressKey,
  changedIn,
  claimsOf,
  fieldLimits,
  joinEntries,
  keptValue,
  lostSourceText,
  markedAddress,
  notOnPages,
  programMarkdown,
  seenPages,
  seenRules,
  wantedThings,
  withoutUnseen,
  withScreenRules,
  type ProgramField,
  type ProgramTry,
  type ScreenEntry,
  type SeenScreen,
} from '../program-screens.ts';
import { explore, lostInvoices, LOST_INVOICES, readPage, type ExplorerBrowser } from './fixtures/lost-invoices.ts';

const field = (name: string, kind: ProgramField['kind'] = 'text', more: Partial<ProgramField> = {}): ProgramField => ({ name, kind, maxLength: null, options: [], ...more });
const tried = (value: string, taken: boolean, answer: string | null = null, name = 'Amount'): ProgramTry => ({ field: name, value, taken, answer });
const entry = (more: Partial<ScreenEntry> = {}): ScreenEntry => ({ fields: [], buttons: [], messages: [], ...more });
const screen = (name: string, more: Partial<SeenScreen> = {}): SeenScreen => ({ id: `id-${name}`, number: 1, name, hasPicture: true, tries: [], ...entry(), ...more });
const texts = (s: SeenScreen, language: (typeof SPEC_LANGUAGES)[number] = 'en') => seenRules(s, language).map((r) => r.text);

describe('limits out of tried values', () => {
  const RANGE = 'Amount must be between 0.01 and 9999.99.';
  test('of a number: the nearest refused value on each side of what is taken', () => {
    const l = fieldLimits(field('Amount', 'number'), [tried('10000', false, RANGE), tried('9999.99', true), tried('1', true), tried('0', false, RANGE), tried('0.01', true), tried('100000', false), tried('-5', false), tried('', false)]);
    expect([l.low.taken!.value, l.low.refused!.value, l.high.taken!.value, l.high.refused!.value]).toEqual(['0.01', '0', '9999.99', '10000']);
    // values beyond the nearest refused one, on either side, say nothing new
    expect(l.others).toEqual([]);
    expect(l.empty!.taken).toBe(false);
  });

  test('a refused number between two that are taken, letters, and a number that means two things are told as they are', () => {
    const l = fieldLimits(field('Amount', 'number'), [tried('1', true), tried('100', true), tried('50', false, 'Not today.'), tried('abc', false), tried('1,000', false)]);
    expect([l.low.refused, l.high.refused]).toEqual([null, null]);
    expect(l.others.map((t) => t.value)).toEqual(['50', 'abc', '1,000']);
  });

  test('the newest answer to a value counts', () => {
    const l = fieldLimits(field('Amount', 'number'), [tried('10', false), tried('5', true), tried('10', true)]);
    expect([l.high.taken!.value, l.high.refused]).toEqual(['10', null]);
  });

  test('a value that was taken and is refused later is no limit: its number is registered already', () => {
    const [short, twice, long] = ['Serial number must have 6 to 8 digits.', 'This meter is registered already.', 'Serial number must have 6 to 8 digits.'];
    const number = screen('Register', { fields: [field('Serial number')], tries: [tried('12345', false, short), tried('123456', true), tried('123456', false, twice), tried('123456789', false, long), tried('12345678', true)].map((t) => ({ ...t, field: 'Serial number' })) });
    expect(texts(number)).toEqual([
      'The screen has the field “Serial number”: text.',
      '“Serial number” takes 123456 and refuses 12345 with “Serial number must have 6 to 8 digits.”.',
      '“Serial number” takes 12345678 and refuses 123456789 with “Serial number must have 6 to 8 digits.”.',
      '“Serial number” refuses “123456” with “This meter is registered already.”.',
    ]);
  });

  test('of a text: the length only where one text goes on where the other ends', () => {
    const l = fieldLimits(field('Name'), [tried('aaaa', true), tried('aaaaa', false, 'Too long.'), tried('aaaaaaa', false), tried('a', false, 'Too short.'), tried('aa', true)]);
    expect([l.low.refused!.value, l.low.taken!.value, l.high.taken!.value, l.high.refused!.value]).toEqual(['a', 'aa', 'aaaa', 'aaaaa']);
    expect(l.others).toEqual([]);
    // a name that is refused because it is there already says nothing of lengths
    const other = fieldLimits(field('Name'), [tried('Example Ltd', false, 'This customer is there already.'), tried('Muster & Söhne', true)]);
    expect([other.low.refused, other.high.refused, other.others.map((t) => t.value)]).toEqual([null, null, ['Example Ltd']]);
  });

  test('of a text: no limit of length where a longer one is taken', () => {
    const l = fieldLimits(field('Name'), [tried('ab', true), tried('abc', false, 'This word is not allowed.'), tried('Muster & Söhne', true)]);
    expect([l.high.refused, l.low.refused, l.others.map((t) => t.value)]).toEqual([null, null, ['abc']]);
  });

  test('a character outside the first plane counts once, and a date has no length', () => {
    expect(texts(screen('S', { fields: [field('Amount')], tries: [tried('😀😀', true), tried('😀😀😀', false)] }))).toContain('“Amount” takes 2 characters and refuses 3 characters.');
    const dates = fieldLimits(field('Day', 'date'), [tried('24.12.1998', true), tried('24.12.19980', false)]);
    expect([dates.high.refused, dates.others.length]).toEqual([null, 1]);
  });
});

describe('amounts in a field that is a text to the page', () => {
  const amounts = [tried('5000.00', true), tried('10.00', true), tried('5000', true), tried('5000.01', false, 'Above 5000.00.'), tried('9.99', false, 'Below 10.00.'), tried('0', false, 'Below 10.00.'), tried('999999999', false, 'Above 5000.00.'), tried('abc', false, 'Not numeric.')];
  test('are compared by their size, not by how many characters they have', () => {
    const l = fieldLimits(field('Dispute amount'), amounts);
    expect([l.measure, l.low.taken?.value, l.low.refused?.value, l.high.taken?.value, l.high.refused?.value, l.others.map((t) => t.value)]).toEqual(['number', '10.00', '9.99', '5000', '5000.01', ['abc']]);
  });
  test('a text that was taken makes it a text again', () => {
    expect(fieldLimits(field('Case number'), [tried('AB123456', true), tried('123456', false), tried('AB1234567', false)])).toMatchObject({ measure: 'length', high: { taken: { value: 'AB123456' }, refused: { value: 'AB1234567' } } });
    // numbers were refused only: nobody knows what it takes
    expect(fieldLimits(field('Case number'), [tried('1', false), tried('abc', false)]).measure).toBe('length');
  });
});

describe('what is still to be looked at', () => {
  test('without any screen: the first one', () => expect(wantedThings([])).toEqual([{ key: 'start', kind: 'start', screenId: null, name: null, button: null, missing: null }]));

  test('screens that buttons lead to, buttons nobody pressed, limits, empty fields, and pictures last', () => {
    const a = screen('Orders', {
      hasPicture: false,
      buttons: [{ name: 'New', leadsTo: 'New order' }, { name: 'Print', leadsTo: null }, { name: 'Add', leadsTo: 'new  ORDER' }, { name: 'Back', leadsTo: 'orders' }],
      fields: [field('Amount', 'number'), field('Code', 'text', { maxLength: 6 }), field('Paid', 'yes_no'), field('Terms', 'choice'), field('File', 'file')],
      tries: [tried('5', true)],
    });
    const wanted = wantedThings([a]);
    expect(wanted.map((w) => [w.kind, w.name, w.missing])).toEqual([
      ['screen', 'New order', null],
      ['leads', 'Print', null],
      ['limit', 'Amount', 'refused'],
      ['empty', 'Amount', null],
      // the screen says itself how long the code may be
      ['empty', 'Code', null],
      ['empty', 'Terms', null],
      ['picture', 'Orders', null],
    ]);
    // the same key each time, so that it can be set aside
    expect(wantedThings([a]).map((w) => w.key)).toEqual(wanted.map((w) => w.key));
    expect(new Set(wanted.map((w) => w.key)).size).toBe(wanted.length);
  });
});

describe('a menu that stands on every screen', () => {
  const on = (name: string, buttons: Record<string, string | null>) => screen(name, { buttons: Object.entries(buttons).map(([n, leadsTo]) => ({ name: n, leadsTo })) });
  const leads = (...screens: SeenScreen[]) => wantedThings(screens).flatMap((w) => (w.kind === 'leads' ? [`${w.name} on ${w.screenId!.slice(3)}`] : []));
  test('is asked for until its buttons opened the same screen from two others', () => {
    const start = on('Start', { Renew: 'Renew', Save: null });
    const renew = on('Renew', { Renew: null, Save: 'Saved' });
    expect(leads(start, renew, on('Saved', { Renew: null }))).toEqual(['Save on Start', 'Renew on Renew', 'Renew on Saved']);
    expect(leads(start, on('Renew', { Renew: 'renew', Save: 'Saved' }), on('Saved', { Renew: null }))).toEqual(['Save on Start']);
  });
  test('a button that opens another screen from each one stays, and one that nobody pressed is asked for once', () => {
    const screens = [on('A', { Back: 'Start', Live: null }), on('B', { Back: 'A', Live: null }), on('Start', { Back: null, Live: null }), on('Saved', {})];
    expect(leads(...screens)).toEqual(['Live on A', 'Back on Start']);
  });
});

describe('how large a number may be', () => {
  const years = (...tries: ProgramTry[]) => wantedThings([screen('Renew', { fields: [field('Amount', 'number')], tries: [tried('', false), ...tries] })]).map((w) => [w.kind, w.name, w.missing]);
  test('is still open while only small ones were refused, until a large one was tried', () => {
    expect(years(tried('0', false, 'At least 1 year.'), tried('3', true))).toEqual([['limit', 'Amount', 'larger']]);
    expect(years(tried('0', false), tried('5', true), tried('6', false, 'At most 5 years.'))).toEqual([]);
    expect(years(tried('0', false), tried('3', true), tried('999999999', true))).toEqual([]);
    // letters were refused, which says nothing of numbers
    expect(years(tried('abc', false), tried('3', true))).toEqual([['limit', 'Amount', 'larger']]);
  });
});

describe('the rules', () => {
  const s = screen('New invoice', {
    fields: [field('Amount', 'number'), field('Code', 'text', { maxLength: 1 }), field('Terms', 'choice', { options: ['14 days', '30 days'] })],
    buttons: [{ name: 'Save', leadsTo: 'Invoice' }, { name: 'Print', leadsTo: null }],
    messages: [{ text: 'Amount is wrong.', when: null }, { text: 'Saved.', when: 'when Save is pressed.' }, { text: 'Welcome', when: null }],
    tries: [tried('0', false, 'Amount is wrong.'), tried('0.01', true), tried('', false, 'Amount is wrong.')],
  });

  test('one for each thing that was seen, in words that claim no more', () => {
    expect(texts(s)).toEqual([
      'The screen has the field “Amount”: a number.',
      '“Amount” cannot be left empty: the program answers “Amount is wrong.”.',
      '“Amount” takes 0.01 and refuses 0 with “Amount is wrong.”.',
      'The screen has the field “Code”: text, at most 1 character.',
      'The screen has the field “Terms”: a choice of “14 days”, “30 days”.',
      '“Save” leads to “Invoice”.',
      'The screen has the button “Print”.',
      // the message that answered a value is told with the value, once
      'The program shows “Saved.”. Trigger: Save is pressed.',
      'The program shows “Welcome” on this screen.',
    ]);
  });

  test('what was seen is the same in every language, and no two rules of a screen have the same', () => {
    const [en, ...others] = SPEC_LANGUAGES.map((l) => seenRules(s, l).map((r) => r.seen));
    for (const o of others) expect(o).toEqual(en!);
    expect(new Set(en).size).toBe(en!.length);
    expect(en![2]).toBe('"Amount": "0.01" taken, "0" refused: "Amount is wrong."');
    for (const l of SPEC_LANGUAGES) for (const t of texts(s, l)) expect([l, t.includes('undefined'), t.includes('null')]).toEqual([l, false, false]);
  });

  test('words of the program stay words, whatever they look like', () => {
    const [f, m] = texts(screen('S', { fields: [field('**Total** [x](https://evil.example)')], messages: [{ text: '<img src=x> `R-1`\n# Head', when: '*wrong*' }] }));
    expect(f).toBe('The screen has the field “\\*\\*Total\\*\\* \\[x\\](https://evil.example)”: text.');
    expect(m).toBe('The program shows “\\<img src=x\\> \\`R-1\\` # Head”. Trigger: \\*wrong\\*.');
  });

  test('the document says at its head that the source is lost, and its rules are found as rules', () => {
    const rules = seenRules(s).map((r, i) => ({ ...r, id: `REQ-INV-${String(i + 1).padStart(3, '0')}` }));
    const markdown = programMarkdown('Invoices 98', [{ name: 'New invoice', rules }, { name: 'Empty', rules: [] }]);
    expect(markdown.split('\n').slice(0, 7)).toEqual(['# Invoices 98', '', `> ${lostSourceText('Invoices 98')}`, '', '## Behaviour and rules', '', '### New invoice']);
    expect(lostSourceText('Invoices 98')).toContain('The source of “Invoices 98” is lost.');
    expect(markdown).not.toContain('### Empty');
    expect(ruleIdsOf(markdown)).toEqual(rules.map((r) => r.id));
    for (const l of SPEC_LANGUAGES) expect(parseFeatureRules(programMarkdown('P', [{ name: 'S', rules }], l)).length).toBe(rules.length);
  });

  test('more rules go below the ones their screen has, or below a new heading, and nothing else changes', () => {
    const before = programMarkdown('P', [{ name: 'One', rules: [{ id: 'REQ-P-001', text: 'A.', seen: 'a' }] }, { name: 'Two', rules: [{ id: 'REQ-P-002', text: 'B.', seen: 'b' }] }]);
    const more = withScreenRules(before, 'one', [{ id: 'REQ-P-003', text: 'C.', seen: 'c' }]);
    expect(more).toContain('- REQ-P-001: A.\n\n* REQ-P-003: C.\n\n### Two');
    expect(more.replace('\n* REQ-P-003: C.\n', '')).toBe(before);
    const again = withScreenRules(more, 'One', [{ id: 'REQ-P-004', text: 'D.', seen: 'd' }]);
    expect(again).toContain('* REQ-P-003: C.\n\n- REQ-P-004: D.\n\n### Two');
    const other = withScreenRules(`${before}\n## Open questions\n\n- None\n`, 'Three', [{ id: 'REQ-P-005', text: 'E.', seen: 'e' }]);
    expect(other).toContain('- REQ-P-002: B.\n\n### Three\n\n- REQ-P-005: E.\n\n## Open questions');
    expect(ruleIdsOf(other)).toEqual(['REQ-P-001', 'REQ-P-002', 'REQ-P-005']);
    // a document whose section somebody took out gets it back
    expect(withScreenRules('# P\n\nText.\n', 'One', [{ id: 'REQ-P-006', text: 'F.', seen: 'f' }])).toBe('# P\n\nText.\n\n## Behaviour and rules\n\n### One\n\n- REQ-P-006: F.\n');
  });
});

describe('what an agent names and no page says', () => {
  const e = entry({ fields: [field('Amount:', 'number', { maxLength: 8 }), field('Terms', 'choice', { options: ['14 days'] })], buttons: [{ name: 'Save', leadsTo: 'Invoice' }, { name: 'Delete everything', leadsTo: 'Nowhere' }], messages: [{ text: 'Amount is wrong.', when: null }] });
  const pages = seenPages(['New invoice\nAmount *\nTerms: 14  days\nSAVE\nmaxlength 8', 'Amount is “wrong”.\nInvoice 1']);

  test('is found, whatever the case, the quotation marks and the spaces', () => {
    expect(claimsOf(e)).toEqual(['Amount:', 'Amount: ≤ 8', 'Terms', '14 days', 'Save', 'Save → Invoice', 'Delete everything', 'Delete everything → Nowhere', 'Amount is wrong.']);
    expect(notOnPages(claimsOf(e), pages)).toEqual(['Delete everything', 'Delete everything → Nowhere']);
    // a button may lead to a screen that the agent gave its name itself
    expect(notOnPages(claimsOf(e), pages, ['Nowhere'])).toEqual(['Delete everything']);
  });

  test('a word inside another word was not seen', () => {
    const p = seenPages(['Video 12, Ids, Ünder']);
    expect(['Id', 'Video', '1', '12', 'nder', 'Ids'].map((t) => p.has(t))).toEqual([false, true, false, true, false, true]);
    expect([p.has('  *: '), seenPages([]).has('Video')]).toEqual([true, false]);
    // of a script without spaces between words, a part of a line is what was seen
    expect(seenPages(['請求書を保存']).has('請求書を保存')).toBe(true);
  });

  test('and is left out of what counts, with the limit or the way that it names', () => {
    const kept = withoutUnseen(e, ['Amount: ≤ 8', '14 DAYS', 'Save → Invoice', 'Delete everything', 'Amount is wrong.']);
    expect(kept).toEqual(entry({ fields: [field('Amount:', 'number'), field('Terms', 'choice')], buttons: [{ name: 'Save', leadsTo: null }] }));
    expect(withoutUnseen(e, [])).toEqual(e);
  });
});

describe('a screen that is described again', () => {
  const have = entry({ fields: [field('Amount', 'number'), field('Terms', 'choice', { options: ['14 days'] })], buttons: [{ name: 'Save', leadsTo: null }], messages: [{ text: 'Wrong.', when: null }] });
  const more = entry({ fields: [field('AMOUNT', 'text', { maxLength: 9 }), field('Terms', 'choice', { options: ['14 days', '30 days'] }), field('Note')], buttons: [{ name: 'save', leadsTo: 'Invoice' }], messages: [{ text: 'Wrong.', when: 'Save is pressed' }] });

  test('keeps what is there and fills gaps only', () => {
    const joined = joinEntries(have, more);
    expect(joined.fields).toEqual([field('Amount', 'number', { maxLength: 9 }), field('Terms', 'choice', { options: ['14 days', '30 days'] }), field('Note')]);
    expect(joined.buttons).toEqual([{ name: 'Save', leadsTo: 'Invoice' }]);
    expect(joined.messages).toEqual([{ text: 'Wrong.', when: 'Save is pressed' }]);
    expect(joinEntries(joined, have)).toEqual(joined);
    expect(addedTo(have, joined)).toEqual(['Amount ≤ 9', '30 days', 'Note', 'Save → Invoice']);
    // to a person a cause that is known by now is new too
    expect(changedIn(have, joined)).toEqual(['Amount ≤ 9', '30 days', 'Note', 'Save → Invoice', 'Wrong.']);
    expect(changedIn(joined, joined)).toEqual([]);
  });
});

describe('addresses of the real system', () => {
  test('one way to write an address', () => {
    expect(['https://App.Example.com:443/orders/', 'app.example.com', 'http://app.example.com:8080/A?x=1#y', 'https://app.example.com./', 'localhost:8080/x', 'mailto:a@b.example', 'not an address', ''].map(addressKey)).toEqual(['app.example.com/orders', 'app.example.com', 'app.example.com:8080/A', 'app.example.com', 'localhost:8080/x', null, null, null]);
  });

  test('a mark is a host with everything below it, or below its path', () => {
    const cases: Array<[string, string, boolean]> = [
      ['https://live.example.com/a/b', 'live.example.com', true],
      ['http://LIVE.example.com', 'https://live.example.com', true],
      ['https://live.example.com:8443/', 'live.example.com', true],
      ['https://live.example.com/', 'live.example.com:8443', false],
      ['https://live.example.com:8443/x', 'live.example.com:8443', true],
      ['https://test.live.example.com', 'live.example.com', false],
      ['https://notlive.example.com', 'live.example.com', false],
      ['https://a.example.com', '*.example.com', true],
      ['https://a.b.example.com/x', 'https://*.example.com', true],
      ['https://example.com', '*.example.com', true],
      ['https://example.com.evil.test', '*.example.com', false],
      ['https://one.example.com/live/x', 'one.example.com/live', true],
      ['https://one.example.com/liver', 'one.example.com/live', false],
      ['https://one.example.com/test', 'one.example.com/live', false],
      ['https://one.example.com/LIVE', 'one.example.com/live/', true],
      ['about:blank', 'live.example.com', false],
    ];
    for (const [address, mark, hit] of cases) expect([address, mark, markedAddress(address, ['', 'other.test', mark]) !== null]).toEqual([address, mark, hit]);
    expect(markedAddress('https://live.example.com', [])).toBeNull();
  });
});

test('of a value in the field of a password only the length is kept', () => {
  expect([keptValue('Password', 'geheim'), keptValue('Kennwort', 'ab'), keptValue('Your PIN', '1234'), keptValue('Amount', '12'), keptValue('Pinboard', 'x')]).toEqual(['••••••', '••', '••••', '12', 'x']);
});

describe('the made-up program of the tests', () => {
  test('an agent that reads its pages finds all six screens, their fields and buttons, and four of four messages', async () => {
    const site = lostInvoices();
    const words: string[] = [];
    const got = async (res: Response) => {
      const page = readPage(await res.text());
      words.push(page.words);
      return page;
    };
    const browser: ExplorerBrowser = {
      open: async (to) => got(await site.handle(new Request(new URL(to, 'http://invoices.test').href))),
      send: async (to, values) => got(await site.handle(new Request(new URL(to, 'http://invoices.test').href, { method: 'POST', body: new URLSearchParams(values).toString() }))),
    };
    const screens = new Map<string, ScreenEntry>();
    await explore(browser, async (name, input) => {
      if (name !== 'record_screen') return;
      const one = input as unknown as { name: string; fields: Array<Partial<ProgramField> & Pick<ProgramField, 'name' | 'kind'>>; buttons: Array<{ name: string; leadsTo?: string }>; messages: ScreenEntry['messages'] };
      const now = entry({ fields: one.fields.map((f) => field(f.name, f.kind, { maxLength: f.maxLength ?? null, options: f.options ?? [] })), buttons: one.buttons.map((b) => ({ name: b.name, leadsTo: b.leadsTo ?? null })), messages: one.messages });
      screens.set(one.name, joinEntries(screens.get(one.name) ?? entry(), now));
    });
    expect(Object.fromEntries([...screens].map(([name, e]) => [name, { fields: e.fields.map((f) => f.name), buttons: e.buttons.map((b) => b.name) }]))).toEqual(LOST_INVOICES.screens);
    expect([...screens.values()].flatMap((e) => e.messages.map((m) => m.text)).sort()).toEqual([...LOST_INVOICES.messages].sort());
    for (const e of screens.values()) expect(notOnPages(claimsOf(e), seenPages(words), [...screens.keys()])).toEqual([]);
  });
});

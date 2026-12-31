import { describe, expect, test } from 'bun:test';
import { asksToGoOn, asksToWrite, plansToWrite, saysItWrites } from '../writing-request.ts';
import { OTHER_QUESTIONS, OTHER_REQUESTS, QUESTIONS, REQUESTS } from './fixtures/writing-requests.ts';

describe('asksToWrite', () => {
  test('no question of 200 is taken for a request to write', () => {
    expect([QUESTIONS, OTHER_QUESTIONS].map((list) => new Set(list).size)).toEqual([100, 100]);
    expect([...QUESTIONS, ...OTHER_QUESTIONS].filter(asksToWrite)).toEqual([]);
  });

  test('a request to write is one, in the languages that people write in', () => {
    expect([...REQUESTS, ...OTHER_REQUESTS].filter((text) => !asksToWrite(text))).toEqual([]);
  });

  test('a request among other words is one: after a greeting, in the second sentence, in a list, after a condition', () => {
    for (const text of [
      'Hello! The brief is attached.\n\nWrite the requirements for the approval.',
      'We talked to finance yesterday. They want a second approver above 5,000. Please write that down as requirements.',
      '- read the brief\n- write the requirements',
      'If the limit is missing, add a requirement for it.',
      'WRITE THE SPECIFICATION OF THE EXPORT',
      'Write it.',
    ]) expect([text, asksToWrite(text)]).toEqual([text, true]);
  });

  test('what becomes a page is a request, whatever else the sentence names', () => {
    for (const text of [
      'Write an overview page of the shop with its features.',
      'Set up the product overview page from the brief.',
      'Write down which emails the shop sends, as a page.',
      'Describe how filters work in a requirements page.',
      'Erstelle eine Übersichtsseite des Produkts.',
      'Schreib die E-Mails des Shops als eigene Seite auf.',
      'Rédige la liste des e-mails sous forme de page.',
    ]) expect([text, asksToWrite(text)]).toEqual([text, true]);
    for (const text of ['Describe how the filters work.', 'Describe what stands on the page about filters.', 'Write a summary of what stands on the page.', 'What stands in a requirements page?', 'Make a list of the emails that the page names.']) expect([text, asksToWrite(text)]).toEqual([text, false]);
  });

  test("somebody else's words, code and what stands in the answer itself are no request", () => {
    for (const text of [
      'What does "write a specification" mean here?',
      'Kim wrote: “Create a page for the archive.” Is that done?',
      'Was heißt „Schreibe die Anforderungen“?',
      '```\nwrite the requirements\n```\nWhat does this script do?',
      'Write a table of the requirements.',
      'Do not write anything. What is missing?',
      'Schreibe noch nichts. Was fehlt?',
      'What is on the page [Write a requirement](/o/acme/specs/SHOP)?',
      '',
      '   ',
    ]) expect([text, asksToWrite(text)]).toEqual([text, false]);
  });

  test('a long message takes no time', () => {
    const long = `${'The page describes what happens when somebody, and nobody else, '.repeat(2_000)}?`;
    const from = performance.now();
    asksToWrite(long);
    asksToWrite('a'.repeat(100_000));
    asksToWrite('"'.repeat(20_001));
    asksToWrite('schreib '.repeat(12_000));
    expect(performance.now() - from).toBeLessThan(500);
  });
});

describe('asksToGoOn', () => {
  test('a few words that only say: go on', () => {
    for (const text of ['Go on', 'continue', 'Please go on with the rest.', 'weiter', 'Mach weiter', 'keep going!']) expect([text, asksToGoOn(text)]).toEqual([text, true]);
  });

  test('a question, or words about something else, do not', () => {
    for (const text of ['', 'What does the matching do?', 'Why did you stop?', 'Does the import go on when the line is lost?', 'Thanks']) expect([text, asksToGoOn(text)]).toEqual([text, false]);
  });
});

test('saysItWrites: a line that writes, whatever it writes, and not one that reads or checks', () => {
  for (const line of ['Write them', 'Write the 14 requirements', 'Drafting the rest', 'Anforderungen schreiben', 'Rédiger les exigences']) expect([line, saysItWrites(line)]).toEqual([line, true]);
  for (const line of ['Read the handbook and 14 files', 'Go through the 13 cases', 'A second agent checks', 'Seiten lesen', '']) expect([line, saysItWrites(line)]).toEqual([line, false]);
});

describe('plansToWrite', () => {
  test("the agent's list says that it writes pages", () => {
    for (const lines of [
      ['Read the brief', 'List the requirements', 'Write the requirement for the tolerance'],
      ['Writing the page about returns'],
      ['Anforderungen zur Mahnung schreiben'],
      ['Lire le cahier des charges', 'Rédiger les exigences'],
      ['Propose the page'],
      ['概要を読む', '要件を書いてください'],
    ]) expect([lines, plansToWrite(lines)]).toEqual([lines, true]);
  });

  test('a list of what it reads, and of the answer that it writes, does not', () => {
    for (const lines of [[], ['Read the checkout page', 'Search the code', 'Write the answer'], ['Compare the two designs'], ['Write a summary of the requirements'], ['Seiten lesen', 'Antwort schreiben']]) expect([lines, plansToWrite(lines)]).toEqual([lines, false]);
  });
});

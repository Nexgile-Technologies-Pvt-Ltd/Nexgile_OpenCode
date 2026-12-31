import { describe, expect, it } from 'bun:test';
import { changeRequestsIn, isAboutChanges, type RequestPassage } from '../change-requests.ts';

const at = (text: string, ...headingPath: string[]): RequestPassage => ({ headingPath, text });
const names = (file: string, ...passages: RequestPassage[]) => changeRequestsIn(file, passages).map((e) => `${e.key ?? '-'} | ${e.title} | ${e.outcome} | ${e.on ?? ''}`);

describe('changeRequestsIn', () => {
  it('reads the rows of a table, with the names of its columns', () => {
    const table = `| No. | Date | Title | Reason | Status |\n| --- | --- | --- | --- | --- |\n| CR-19 | 12.03.2024 | Resellers bought everything | One customer bought 400 ferns. At most 20 of one product. | done |\n| CR-20 | 2024-04-02 | A smallest order of 20 euros | Too costly | rejected |\n| CR-21 | | Print the label | nobody asked again | open |`;
    expect(names('Changes.xlsx', at(table, 'Sheet 1'))).toEqual(['CR-19 | Resellers bought everything | done | 2024-03-12', 'CR-20 | A smallest order of 20 euros | dropped | 2024-04-02', 'CR-21 | Print the label | open | ']);
    const [first] = changeRequestsIn('Changes.xlsx', [at(table, 'Sheet 1')]);
    expect(first!.text).toBe('Date: 12.03.2024\nTitle: Resellers bought everything\nReason: One customer bought 400 ferns. At most 20 of one product.\nStatus: done');
    expect(first!.section).toBe('Sheet 1');
  });

  it('finds the title of a row without a heading row, and of a table whose columns have other names', () => {
    expect(names('list.csv', at('| CR 7 | IT | Free delivery from 50 euros |\n| CR 8 | | Two\\|three pieces |'))).toEqual(['CR-7 | Free delivery from 50 euros | done | ', 'CR-8 | Two|three pieces | done | ']);
    expect(names('Änderungen.xlsx', at('| Nummer | Betreff | Stand |\n|---|---|---|\n| ÄA-3 | Bezahlte Aufträge nicht stornieren | abgelehnt |'))).toEqual(['ÄA-3 | Bezahlte Aufträge nicht stornieren | dropped | ']);
  });

  it('reads headings with what stands under them, also in several pieces', () => {
    expect(
      changeRequestsIn('Requests.docx', [at('Asked for by accounting on 3 May 2023.\n\nStatus: done', 'Requests', 'CR-4: No cancelling after paying'), at('It took nine days by hand.', 'Requests', 'CR-4: No cancelling after paying', 'Why')]),
    ).toEqual([{ key: 'CR-4', title: 'No cancelling after paying', text: 'Asked for by accounting on 3 May 2023.\n\nStatus: done\nIt took nine days by hand.', section: 'Requests › CR-4: No cancelling after paying', outcome: 'done', on: '2023-05-03' }]);
  });

  it('reads what became of an entry behind its name, and not from a name that only has such a word', () => {
    expect(names('Requests.docx', at('Too costly.', 'CR-1 Gift paper (rejected)'), at('Soon.', 'CR-2 Points [open]'), at('Zu teuer.', 'CR-3 Geschenkpapier (abgelehnt am 3. Mai 2023)'), at('Since May.', 'CR-4 Rejected orders are shown'), at('Fine.', 'CR-5 Limit (20 pieces)'))).toEqual([
      'CR-1 | Gift paper (rejected) | dropped | ', 'CR-2 | Points [open] | open | ', 'CR-3 | Geschenkpapier (abgelehnt am 3. Mai 2023) | dropped | 2023-05-03', 'CR-4 | Rejected orders are shown | done | ', 'CR-5 | Limit (20 pieces) | done | ',
    ]);
  });

  it('reads a file whose headings are pieces of their own: they are no words of the entry, and one with nothing below it is an entry all the same', () => {
    const pieces = [at('Change requests', 'Change requests'), at('CR-7 Rounding', 'Change requests', 'CR-7 Rounding'), at('Because of the bank.', 'Change requests', 'CR-7 Rounding'), at('CR-8 Dark colours', 'Change requests', 'CR-8 Dark colours')];
    expect(changeRequestsIn('Change requests.docx', pieces).map((e) => [e.key, e.title, e.text])).toEqual([['CR-7', 'Rounding', 'Because of the bank.'], ['CR-8', 'Dark colours', '']]);
    expect(names('Decisions.docx', at('Decisions', 'Decisions'), at('No dark colours', 'Decisions', 'No dark colours'))).toEqual(['- | No dark colours | done | ']);
  });

  it('takes what stands before the entries of a document for no entry, and a heading without a number for one when none has a number', () => {
    expect(names('Change requests.docx', at('Agreed with sales.', 'Change requests'), at('At most 20.', 'Change requests', 'CR-1 Limit'), at('Fewer colours.', 'Change requests', 'Colours'))).toEqual(['CR-1 | Limit | done | ', '- | Colours | done | ']);
    expect(names('Decisions.docx', at('Agreed with sales.', 'Limit of 20'), at('Because of dark evenings.', 'Dark colours'))).toEqual(['- | Limit of 20 | done | ', '- | Dark colours | done | ']);
  });

  it('reads paragraphs and lists that begin with a number', () => {
    expect(names('notes.md', at('Before.\n\n**CR-11** – Refuse a second voucher. It was used twice.\n\n- CR-12: Points end on 31 March 2025\n- CR-13 Nothing'))).toEqual(['CR-11 | Refuse a second voucher. | done | ', 'CR-12 | Points end on 31 March 2025 | done | 2025-03-31', 'CR-13 | Nothing | done | ']);
  });

  it('takes the findings and decisions of a file that is about them', () => {
    expect(names('Audit 2024.pdf', at('Passwords had 8 signs. From now on 12.', 'Findings', 'Finding 3: Short passwords'), at('Everybody could see it.', 'Findings', 'Finding 4'))).toEqual(['Finding 3 | Short passwords | done | ', 'Finding 4 | Finding 4 | done | ']);
    expect(names('Decisions of the board.docx', at('We do not send plants to the islands. Decided on 1 June 2023.', 'Islands'), at('| A | B |\n| --- | --- |\n| 1 | 2 |', 'Empty'))).toEqual(['- | Islands | done | 2023-06-01']);
  });

  it('takes the numbers of rules in other files for none', () => {
    const rules = at('| ID | Rule |\n| --- | --- |\n| BR-7 | An order needs a card. |\n| REQ-12 | UTF-8 only. |\n\nISO-8601 is used.\n\nFinding 3 friends is easy.', 'Rules');
    expect(changeRequestsIn('Handbook.docx', [rules])).toEqual([]);
    expect(isAboutChanges('Handbook.docx')).toBe(false);
    for (const name of ['CR list.xlsx', 'change_requests-2023.csv', 'Entscheidungen 2024.docx', 'Décisions.pdf', '変更要求一覧.xlsx', 'audit-report.pdf']) expect(isAboutChanges(name)).toBe(true);
    for (const name of ['Exchange rates.xlsx', 'crisis.md', 'Auditorium.pdf', 'Precision.docx']) expect(isAboutChanges(name)).toBe(false);
  });

  it('answers nothing for an empty file, and not more than it may for a huge one', () => {
    expect(changeRequestsIn('Changes.xlsx', [])).toEqual([]);
    expect(changeRequestsIn('Changes.xlsx', [at('')])).toEqual([]);
    const huge = Array.from({ length: 30 }, (_, p) => at(Array.from({ length: 100 }, (_, i) => `| CR-${p * 100 + i + 1} | Title of it ${'x'.repeat(500)} |`).join('\n')));
    const from = performance.now();
    const found = changeRequestsIn('Changes.xlsx', huge);
    expect(found).toHaveLength(2_000);
    expect(found[0]!.title.length).toBe(300);
    expect(performance.now() - from).toBeLessThan(5_000);
  });
});

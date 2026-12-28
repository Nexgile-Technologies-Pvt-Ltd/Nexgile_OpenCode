/**
 * The converter fixtures (fixtures/) with their content type, what their Markdown must and must not hold, and the notes
 * of their reading report (DRD-1; none unless named), one of each unless a number follows, and with places in full. word-*.docx are written by
 * word-file.ts, excel-*.xlsx by excel-file.ts, flow.* by drawing-file.ts.
 */
import { RETURNS_LINKS } from '@nexgile/file-readers/testing/drawing-file'

export const FIXTURE_TYPES: Array<{ file: string; type: string; expect: string[]; not?: string[]; notes?: Array<string | [code: string, count: number] | { code: string; count: number; places: string[] }> }> = [
  { file: 'requirements-3mb.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', expect: ['# Sign-in requirements', '## Link expiry', 'magnetic lantern policy', '## Audit', '[Picture 1: not read]'], notes: [{ code: 'pictures', count: 1, places: ['picture 1 under "Link expiry"'] }] },
  {
    file: 'word-table.docx',
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    expect: ['| Team | 2 days |  | Weekdays only. / Not on public holidays. |', '| Region | Both columns | Both columns |', 'Table inside row 2:\n\n| Port | Fee |'],
  },
  {
    file: 'word-struck.docx',
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    expect: ['~~Refunds within 14 days~~ (removed) Refunds within 30 days', 'Underlined words and words struck no more still hold.'],
    notes: [['struck_text', 2]],
  },
  {
    file: 'word-changes.docx',
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    expect: ['We answer within [deleted: 2 days][inserted: 5 days].'],
    not: ['Example'],
    notes: [['open_changes', 2]],
  },
  {
    file: 'word-comments.docx',
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    expect: ['We answer within 2 days.\n\n[Comment 1: Operations says 5 days, not 2] [Reply to comment 1: Agreed, change it]\n\nBy email only.\n\n[Comment 2: And by phone?] (resolved)\n\nEverything'],
    not: ['Example', 'Sample'],
    notes: [['comments', 2]],
  },
  {
    file: 'word-header.docx',
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    expect: ['Page header: DRAFT, superseded by policy 12\n\nPage footer: Internal\n\n# Refund policy\n\nRefunds within 14 days.'],
  },
  { file: 'rate-limits.pdf', type: 'application/pdf', expect: ['Rate limits', '600 requests a minute', 'Burst allowance'] },
  { file: 'handbook-80-pages.pdf', type: 'application/pdf', expect: ['Session handbook scope'] },
  // two pages that are pictures of text, as a scanner makes them
  { file: 'scan-2-pages.pdf', type: 'application/pdf', expect: [], not: ['agreement'], notes: ['no_text'] },
  // one line on the first of ten pages, a frame on the others
  { file: 'one-line-10-pages.pdf', type: 'application/pdf', expect: ['signed pages follow as pictures'], notes: ['little_text'] },
  {
    file: 'excel-blanks.xlsx',
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    expect: ['| Row | Country | Limit | Days | Rate |\n| --- | --- | --- | --- | --- |\n| 2 | France |  | 14 | 0.1 |', '| 4 | Spain | 700 |  | 0.2 |'],
  },
  {
    file: 'excel-empty-sheet.xlsx',
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    expect: ['## Draft\n\nThis sheet is empty.\n\n## Fees', '| 2 | Oslo | 4711 |'],
  },
  {
    file: 'excel-two-tables.xlsx',
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    expect: ['Terms of 2026\n\n| Row | Plan | Seats |', '| 4 | Team | 50 |\n\n| Row | Port | Opens | Note |'],
  },
  {
    file: 'excel-formulas.xlsx',
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    expect: [
      '| 4 | A-3 | 3000 | (not calculated) | Open |',
      '### Formulas on this sheet\n\n- C2:C4 (Fee) = `IF(B2>1000,B2*FeeRate,Rates!$B$3)` (not calculated in 1 of 3 cells), with B (Order value), Rates!B3 (Smallest fee / Value)',
      '- D2:D4 (Status): one of Open, Paid',
      '## Named ranges\n\n- FeeRate = `Rates!$B$2`, now 0.02',
    ],
  },
  {
    file: 'excel-hidden.xlsx',
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    expect: ['## Rates\n\n| Row | Country | Limit | Internal (hidden) |', '| 3 (hidden) | Spain | 300 | 250 |\n\n## Hidden sheet: Rates 2025\n\nThis sheet is hidden in Excel and may be out of date.', '## Hidden sheet: Lists'],
    notes: [{ code: 'hidden_sheets', count: 2, places: ['Rates 2025', 'Lists'] }, { code: 'hidden_cells', count: 1, places: ['Sheet "Rates": row 3; column C'] }],
  },
  {
    file: 'excel-notes.xlsx',
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    expect: ['Note on B2 (Limit): Is this per month? [Reply: Yes, @someone asked for it]\n\nNote on C3 (Days): Operations says 5 days, not 10'],
    not: ['Example', 'Sample', 'Threaded comment'],
    notes: [['comments', 2]],
  },
  {
    file: 'excel-formats.xlsx',
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    expect: ['| 2 | 2026-07-01 | 5% | €1,234.50 | 14:30 | 2026-07-01 09:00 | 007 | 1200000000000 |'],
  },
  { file: 'pricing.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', expect: ['## Pricing', '4711', 'Enterprise'] },
  { file: 'roadmap.pptx', type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', expect: ['Roadmap', 'single sign-on for every plan', 'audit export to object storage'] },
  {
    file: 'slides-notes.pptx',
    type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    expect: [
      'Slide footer: Internal, spring 2026\n\nBehind the slides: DRAFT\n\n## Slide 1: Returns',
      '## Slide 2: Terms by country\n\n| Country | Limit | Days |\n| --- | --- | --- |\n| France | 100 | 14 |\n| Spain |  | 10 |\n\n[Comment 1: Is Spain right?] [Reply to comment 1: Yes, the shop there is new]',
      '## Slide 3: Terms of last year (hidden slide)',
      '## Slide 4: Refunds\n\n*   Refunds within 5 days\n\nSpeaker notes: Decided on 3 March: 5 days, Legal agreed.\n\nThe shop in Lyon asks for 7 days.',
    ],
    not: ['Click to edit', 'A footer of the notes'],
    notes: [{ code: 'hidden_slides', count: 1, places: ['slide 3'] }, ['comments', 1]],
  },
  {
    file: 'slides-moved.pptx',
    type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    expect: ['## Slide 1: Ask for a return\n\n*   In the app or by phone\n\n## Slide 2: Pack the parcel\n\n*   Label on top\n\n## Slide 3: Send the money\n\n*   Within 5 days\n\nSpeaker notes: The bank needs one day.'],
  },
  // DRD-8: the same flow chart in every format that can hold one
  ...(
    [
      ['flow.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'Arrows on this slide:'],
      ['flow.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Arrows in this drawing:'],
      ['flow.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Arrows on this sheet:'],
      ['flow.vsdx', 'application/vnd.ms-visio.drawing.main+xml', 'Arrows on this page:'],
      ['flow.drawio', 'application/vnd.jgraph.mxfile', 'Arrows on this page:'],
    ] as const
  ).map(([file, type, heading]) => ({ file, type, expect: [`${heading}\n\n${RETURNS_LINKS}`] })),
  { file: 'pictures.pdf', type: 'application/pdf', expect: ['The way of a return\n\n[Picture 1: not read]', 'The till\n\n[Picture 2: not read]'], notes: ['little_text', { code: 'pictures', count: 2, places: ['picture 1 on page 1', 'picture 2 on page 2'] }] },
  { file: 'regions.csv', type: 'text/csv', expect: ['| Row | region | capital | launch |\n| --- | --- | --- | --- |\n| 2 | north | Oslo | 2027 |\n| 3 | south | Lisbon | 2028 |'] },
  {
    file: 'rates-semicolon.csv',
    type: 'text/csv',
    expect: ['| Row | Zone | Straße | Gebühr |', '| 2 | Süd | Käthe-Kollwitz-Straße 5; Hof | 12,50 |\n| 3 | West |  | 8,00 |\n| 4 | Nord | Am Markt 1 / Hinterhaus | 9,90 |'],
    notes: [{ code: 'encoding_guessed', count: 1, places: ['Windows-1252'] }],
  },
  {
    file: 'returns-windows-1252.txt',
    type: 'text/plain',
    expect: ['Rückgabe und Umtausch', 'Ab einem Wert von 40 € trägt das Geschäft die Kosten, außer bei Maßanfertigungen.', 'Die „Übergabe“'],
    notes: [{ code: 'encoding_guessed', count: 1, places: ['Windows-1252'] }],
  },
  {
    file: 'returns-shift-jis.txt',
    type: 'text/plain',
    expect: ['返品と交換', '30日以内であれば返品できます。', 'オーダーメイドの品は返品できません。'],
    notes: [{ code: 'encoding_guessed', count: 1, places: ['Shift_JIS'] }],
  },
  { file: 'excel-unicode-text.txt', type: 'text/plain', expect: ['Land\tHauptstadt\tBetrag', 'Österreich\tWien\t1.234,50 €', 'Polska\tŁódź\t99,00 zł', '日本\t東京\t¥500'] },
  { file: 'glossary.html', type: 'text/html', expect: ['# Glossary', '## Workspace', 'cloud computer that runs agents'], not: ['window.evil', '<script'] },
  {
    file: 'struck.html',
    type: 'text/html',
    expect: ['~~Refunds within 14 days~~ (removed) Refunds within 30 days', '~~By letter only~~ (removed)', '~~A fee of 5 EUR~~ (removed) No fee', '~~For members~~ (removed) For everybody'],
    notes: [['struck_text', 4]],
  },
  {
    file: 'confluence-export.html',
    type: 'text/html',
    expect: [
      '| Region | Country | Amount | Days |\n| --- | --- | --- | --- |\n| Nordics | Norway | 910 NOK / with receipts | 14 |\n| Nordics | Iceland | 13,400 ISK | 21 |\n| South | Portugal | 69 EUR | 30 |',
      'State: APPROVED\n\nBefore you book\n\nAsk your manager ~~two weeks~~ (removed) four weeks ahead.\n\nOlder limits\n\nUntil 2024 every country had 50 EUR.',
      '*   [x] Tell the travel office\n*   [ ] Update the booking form',
      '**The export**\n\n```sql\nselect country, amount\nfrom   allowances\nwhere  days > 14\n```',
      '[Confluence macro: drawio, not included]',
      'described in Booking form and at [the form](https://travel.example/form)',
    ],
    not: ['never read this', 'Assistant', 'Expand source', 'alert', 'styles/site.css'],
    notes: [['struck_text', 1], ['hidden_text', 1], { code: 'macros', count: 1, places: ['drawio'] }],
  },
  {
    file: 'confluence-storage.html',
    type: 'text/html',
    expect: [
      '| Iceland | ✅ 13,400 ISK | 21 |',
      'State: Approved\n\n**Before you book**\n\nAsk your manager ~~two weeks~~ (removed) four weeks ahead, see Booking form.',
      '*   [x] Tell the travel office by 2026-07-01\n*   [ ] Update the form',
      "```sql\nselect country\nfrom   allowances\nwhere  days > 14 and name <> '<none>'\n```",
      '[Confluence macro: jira, not included] (TRAVEL-42)\n\n[Confluence macro: include, not included] (Rules for hotels)',
    ],
    not: ['Type your task here', 'Green', 'Tickets', 'CDATA'],
    notes: [['struck_text', 1], { code: 'macros', count: 2, places: ['jira', 'include'] }],
  },
  // DRD-14: transcripts of meetings
  {
    file: 'teams.vtt',
    type: 'text/vtt',
    expect: [
      '## 00:00:04 Marta Lindqvist\n\nGood morning. Two points today, the parcels that come back, and the new depot.',
      "## 00:12:31 Marta Lindqvist, Tomás O'Brien\n\n**Marta Lindqvist** (00:12:31): How long may a customer keep a hired scaffold?\n\n**Tomás O'Brien** (00:12:35): Six weeks. After that the deposit pays for it.",
      '## 10:03:20 Marta Lindqvist',
    ],
    not: ['5b0c9a52', '-->', 'WEBVTT'],
  },
  { file: 'zoom.srt', type: 'application/x-subrip', expect: ['## 00:00:01 Wen Li\n\nThe depot in Leiden opens at six. Nobody is there before.', '## 00:03:10 Ivo Kranz\n\nThen the van waits at the gate.'], not: ['-->'] },
  { file: 'notes.md', type: 'text/markdown', expect: ['# Meeting notes', '## Open questions'] },
]

/** The notes of a fixture as its report has them. */
export const notesOf = (fixture: (typeof FIXTURE_TYPES)[number]) =>
  (fixture.notes ?? []).map((note) => (typeof note === 'string' ? { code: note, count: 1, places: [] } : Array.isArray(note) ? { code: note[0], count: note[1], places: [] } : note))

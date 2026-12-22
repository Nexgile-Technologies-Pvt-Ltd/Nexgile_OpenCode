/**
 * The converter fixtures (fixtures/) with their content type, what their Markdown must and must not hold, and the notes
 * of their reading report (DRD-1; none unless named).
 */
export const FIXTURE_TYPES: Array<{ file: string; type: string; expect: string[]; not?: string[]; notes?: string[] }> = [
  { file: 'requirements-3mb.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', expect: ['# Sign-in requirements', '## Link expiry', 'magnetic lantern policy', '## Audit'] },
  { file: 'rate-limits.pdf', type: 'application/pdf', expect: ['Rate limits', '600 requests a minute', 'Burst allowance'] },
  { file: 'handbook-80-pages.pdf', type: 'application/pdf', expect: ['Session handbook scope'] },
  // two pages that are pictures of text, as a scanner makes them
  { file: 'scan-2-pages.pdf', type: 'application/pdf', expect: [], not: ['agreement'], notes: ['no_text'] },
  // one line on the first of ten pages, a frame on the others
  { file: 'one-line-10-pages.pdf', type: 'application/pdf', expect: ['signed pages follow as pictures'], notes: ['little_text'] },
  { file: 'pricing.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', expect: ['## Pricing', '4711', 'Enterprise'] },
  { file: 'roadmap.pptx', type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', expect: ['Roadmap', 'single sign-on for every plan', 'audit export to object storage'] },
  { file: 'regions.csv', type: 'text/csv', expect: ['region,capital,launch', 'south,Lisbon,2028'] },
  { file: 'glossary.html', type: 'text/html', expect: ['# Glossary', '## Workspace', 'cloud computer that runs agents'], not: ['window.evil', '<script'] },
  { file: 'notes.md', type: 'text/markdown', expect: ['# Meeting notes', '## Open questions'] },
]

/** The converter fixtures (fixtures/) with their content type and what their Markdown must and must not hold. */
export const FIXTURE_TYPES: Array<{ file: string; type: string; expect: string[]; not?: string[] }> = [
  { file: 'requirements-3mb.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', expect: ['# Sign-in requirements', '## Link expiry', 'magnetic lantern policy', '## Audit'] },
  { file: 'rate-limits.pdf', type: 'application/pdf', expect: ['Rate limits', '600 requests a minute', 'Burst allowance'] },
  { file: 'pricing.xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', expect: ['## Pricing', '4711', 'Enterprise'] },
  { file: 'roadmap.pptx', type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', expect: ['Roadmap', 'single sign-on for every plan', 'audit export to object storage'] },
  { file: 'regions.csv', type: 'text/csv', expect: ['region,capital,launch', 'south,Lisbon,2028'] },
  { file: 'glossary.html', type: 'text/html', expect: ['# Glossary', '## Workspace', 'cloud computer that runs agents'], not: ['window.evil', '<script'] },
  { file: 'notes.md', type: 'text/markdown', expect: ['# Meeting notes', '## Open questions'] },
]

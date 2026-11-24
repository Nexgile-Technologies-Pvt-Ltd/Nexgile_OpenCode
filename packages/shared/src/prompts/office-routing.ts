/**
 * Which to make when a spreadsheet, document or deck is asked for (ART-61, #303): an artifact
 * unless a file format is named. The system prompt already said so, yet a live run (DeepSeek,
 * 23 Nov 2026) read the spreadsheets guide, which only taught `xlsx-tool`, and built an .xlsx for
 * "Make a spreadsheet budget … with formulas". So each Office tool's guide and its `--help` open
 * with the rule, word for word (`office-routing.test.ts` checks the guide and the three scripts).
 *
 * Model-facing text: English, in code.
 */
export const OFFICE_TOOL_ROUTING = {
  xlsx: 'No file format named ("a spreadsheet budget with formulas", "a tracker"): make a `sheet` artifact with `create_artifact`, not an .xlsx. It keeps formulas, totals and several sheets, and exports to .xlsx. Use `xlsx-tool` only when the person names Excel or .xlsx, for an .xlsx they already have, or when `create_artifact` is not offered.',
  docx: 'No file format named ("write a launch plan document", "a report"): make a `doc` artifact with `create_artifact`, not a .docx. It exports to Word. Use `docx-tool` only when the person names Word or .docx, for a .docx they already have, or when `create_artifact` is not offered.',
  pptx: 'No file format named ("a 6-slide deck", "a presentation"): make a `slides` artifact with `create_artifact`, not a .pptx. It exports to PowerPoint. Use `pptx-tool` only when the person names PowerPoint or .pptx, for a .pptx they already have, or when `create_artifact` is not offered.',
} as const

export type OfficeTool = keyof typeof OFFICE_TOOL_ROUTING

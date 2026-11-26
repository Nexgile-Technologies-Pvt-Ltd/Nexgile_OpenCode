/**
 * The look rules every designed page shares (ART-06, #239): the treatment, the
 * palette, the type and Claude's list of looks that mark a page as machine-made.
 *
 * One source for every prompt and guide that tells the agent how a page should
 * look: UI Designer's instructions (`modes/specialist-modes.ts`) take
 * `DESIGN_LOOK_RULES`, and the agent-facing artifacts guide (`artifacts.md`,
 * ART-15) embeds `designGuideMarkdown()` verbatim (`scripts/sync-artifacts-guide.ts`),
 * which `__tests__/design-guide.test.ts` checks, so the two never drift.
 *
 * Adapted from Claude's artifact-design guidance as the Coding Agent wrote it up
 * (docs/Artifacts_Gap_Analysis.md §2.5, branch feat/artifacts) and its
 * `AI_LOOKS_TO_AVOID` (src/core/prompts/sections/artifacts.ts). Browser-safe:
 * plain strings only.
 */

/**
 * The looks to avoid unless the person asks for one: each is a default a model
 * reaches for when nothing grounds the page in its subject.
 */
export const AI_LOOKS_TO_AVOID: readonly string[] = [
  'a purple-to-blue gradient hero on white',
  'slate or zinc greys with one indigo or violet accent on everything',
  'warm cream (#F4F1EA) with a serif and terracotta as the default look',
  'near-black with one acid-green or vermilion pop',
  'broadsheet hairlines with dense columns',
  'emoji as section markers',
  'everything centred',
  'large rounded corners on everything',
  'an accent rail on rounded cards (a coloured left border on a rounded box, callouts and notes included)',
]

/** The list in one line, for prompts. */
export const AI_LOOKS_TO_AVOID_TEXT = AI_LOOKS_TO_AVOID.join('; ')

/** Utilitarian or editorial: the request decides, not a house style. */
export const DESIGN_TREATMENTS = `Choose the treatment from the request before anything else:
- Utilitarian, for tools, settings, forms, reports, plans, memos and dashboards: polished, a real type hierarchy, considered spacing, a proper palette, surfaces with some depth, no gigantic hero; the finish comes from the style, not from ornament.
- Editorial, for a landing page, a launch, a game or a page people keep or share: a distinctive point of view and one real aesthetic risk, with the boldness in one place and the rest quiet.
- When unsure, utilitarian: a well-composed page is always acceptable; an over-designed visual identity sometimes isn't.`

/** Who decides the colours: the person, then the project's tokens, then the subject. Never a house palette. */
export const PALETTE_RULE = `Who decides the look: the person's own words first, then the project's own tokens, then your own choices for this subject.
- Project tokens first: a Tailwind config (\`theme.colors\` or \`theme.extend.colors\`, an \`@theme\` block in Tailwind v4), CSS variables in a global stylesheet, or a theme or tokens file. Where the project has them, use their names and values exactly and add only what is missing.
- Otherwise choose the palette from the subject: its world, its audience and its job (a bakery's flour, crust and oven; a clinic's calm; a trading desk's density). Name the choice in one line of your reply, in plain words and without hex values, for example "Palette: warm flour neutrals with a crust-brown accent, from the bakery itself."
- For a page, the quickest good palette is a design style (\`kit:styles/<style>.css\`): pick the one whose world fits the subject, not the one used last. No style is the default, and there is no default palette: never fall back to slate with an indigo or violet accent. Neutrals are chosen too: a grey with a slight bias toward the accent's hue; pure white or near-black only on purpose.`

/** One display face, one text face, sizes from a scale. */
export const TYPOGRAPHY_RULE = `Type: one display face for titles, used with restraint, and one text face for everything else (a mono face only for code and figures), each with a real fallback stack. Take every size from one scale, never an ad-hoc value; keep running text near 65 characters wide; balance headings (\`text-wrap: balance\`) and give uppercase labels a little letter-spacing.`

/** The checklist run on the plan before any code is written. */
export const AVOID_CHECKLIST = `Before you write the page, check your plan against this list and change anything that matches, unless the person asked for it (their direction always wins):
${AI_LOOKS_TO_AVOID.map(look => `- [ ] Not ${look}`).join('\n')}

These are clichés, not a ban on finish. Depth, gradients, rounded surfaces and colour are right when they come from the chosen style (a Midnight glow, an Aurora mesh, Studio's rounded cards). A bare page is a miss too: system font, white ground, thin grey borders and nothing but text and bullets.`

/** The whole look block, as prompts carry it (UI Designer). */
export const DESIGN_LOOK_RULES = `TREATMENT:
${DESIGN_TREATMENTS}

PALETTE:
${PALETTE_RULE}

TYPOGRAPHY:
${TYPOGRAPHY_RULE}

AVOID THE AI LOOK:
${AVOID_CHECKLIST}`

/**
 * The same rules as a Markdown section, for the agent-facing artifacts guide
 * (`artifacts.md`, ART-15). The guide embeds this text exactly; the test fails
 * when its copy differs.
 */
export function designGuideMarkdown(): string {
  return `## Design: the look

### Treatment

${DESIGN_TREATMENTS}

### Palette

${PALETTE_RULE}

### Typography

${TYPOGRAPHY_RULE}

### Avoid the AI look

${AVOID_CHECKLIST}
`
}

/** The visual types whose quickstart carries `lookRulesFor` (html has the design brief instead). */
export type LookRulesType = 'slides' | 'design' | 'app' | 'data'

/** How each visual type takes its colours: the same order as `PALETTE_RULE`, in that type's own terms. */
const TYPE_PALETTE_RULES: Readonly<Record<LookRulesType, string>> = {
  slides: 'Palette: the person\'s colours first, then the project\'s design system, then the subject. Pick the theme whose world fits the subject and the audience, never the one used last; no theme is the default. Make it this deck\'s own with a custom theme (`"theme": { "base": "<style>", "accent": "#…", "surface": "#…", "palette": [...] }`) in colours from the subject\'s world (a museum\'s night sky, a bakery\'s crust), each at 4.5:1 against what it sits on, and name the palette in one line of your reply, without hex values.',
  design: 'Palette: the person\'s colours first, then the project\'s design system, then the subject: three to five colours from its world (a bakery\'s flour, crust and oven brick; a clinic\'s calm), text at 4.5:1 on its fill. Name the palette in one line of your reply, without hex values. There is no default palette: never slate or zinc with one indigo or violet accent.',
  app: 'Palette: the `// @style` line is the app\'s whole palette. Pick the style whose world fits the subject and the reader, never the one a starter is shown in or the one used last, and name it in one line of your reply. Colours come only through its tokens.',
  data: 'Palette: the `style` is the dashboard\'s whole palette (a design system in force wins). Pick the one whose world fits the subject and the reader (`executive` for a board, `terminal` for CI), never the one used last or by habit.',
}

/**
 * The look rules the quickstart of a visual type other than html carries (ART-06): its palette rule and,
 * where the model lays the content out itself, the looks to avoid, so the guide read before making one says
 * what the artifacts guide's "Design: the look" says. The html quickstart leads with the design brief instead.
 */
export function lookRulesFor(type: LookRulesType): string {
  const lines = [`THE LOOK (from the artifacts guide's "Design: the look")`, `- ${TYPE_PALETTE_RULES[type]}`]
  // A data artifact is drawn by the app: its layout is fixed, so the looks to avoid are not the model's to make
  if (type !== 'data') lines.push(`- Avoid the AI look unless the person asked for it: ${AI_LOOKS_TO_AVOID_TEXT}. Depth, gradients and colour are right when they come from the chosen style.`)
  return lines.join('\n')
}

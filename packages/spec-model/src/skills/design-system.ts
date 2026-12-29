/**
 * UX-3: the project's **Design system**, kept as one knowledge note of a fixed name: its colour tokens, type scale,
 * spacing, shapes and component snippets, so each wireframe looks like the last one.
 *
 * - The built-in skill `builtin/design-system` (`builtin/design-system.md`) has the Specs agent take them from the
 *   references the person gives (screens, a design file's export, a knowledge image, a site) or from the project's
 *   accepted wireframes (`read_wireframe`), and propose the note (`propose_document`, type `note`) in the format below;
 *   when the note exists, it suggests the changes in the note's document instead.
 * - UX-1's `builtin/wireframe-requirement` (version 3) looks for the note by its name with `search_knowledge`, reads it
 *   with `read_knowledge_file`, and draws with its tokens.
 *
 * Both skills are text for a model, so this module holds what they must agree on, and
 * `src/__tests__/design-system.test.ts` checks that both texts say it. The reader below (`designSystemOf`) serves those
 * checks, platform-api's harness test and the rubrics (`rubrics/design-system.rubric.md`,
 * `rubrics/wireframe-requirement.rubric.md`); nothing in the product runs it.
 */

/** The built-in skill's source (`spec_documents.skill_source` of a project's copy). */
export const DESIGN_SYSTEM_SOURCE = 'builtin/design-system';

/** The knowledge note's name: what the skill proposes and what Wireframe this requirement searches for. */
export const DESIGN_SYSTEM_NOTE = 'Design system';

/** The note's level-2 headings, in order. */
export const DESIGN_SYSTEM_SECTIONS = ['Colours', 'Type', 'Spacing', 'Shapes', 'Components', 'Where it came from', 'Not decided yet'] as const;

/** The colour tokens of **Colours**, each a `#rrggbb` value, in order. */
export const DESIGN_SYSTEM_COLOURS = ['page', 'surface', 'text', 'muted', 'border', 'bar', 'bar-text', 'primary', 'primary-text', 'focus', 'error', 'error-text', 'success', 'success-text'] as const;
export type DesignSystemColour = (typeof DESIGN_SYSTEM_COLOURS)[number];

/** The type tokens of **Type**: a size in pixels and a weight each. */
export const DESIGN_SYSTEM_TYPE = ['heading-1', 'heading-2', 'body', 'label', 'small'] as const;

/** The spacing tokens of **Spacing**, in pixels. */
export const DESIGN_SYSTEM_SPACING = ['space-xs', 'space-s', 'space-m', 'space-l', 'space-xl'] as const;

/** The tokens of **Shapes**: two corner radii and a border width in pixels, and a shadow (CSS, or `none`). */
export const DESIGN_SYSTEM_SHAPES = ['radius-s', 'radius-l', 'border-width', 'shadow'] as const;

/** The components of **Components**, each a level-3 heading with one fenced `html` snippet. */
export const DESIGN_SYSTEM_COMPONENTS = ['Button', 'Field', 'Card', 'Top bar', 'Message'] as const;

/** The token whose colour each part of a wireframe takes (UX-2's parts: the top bar, the main button, the page, the message). */
export const DESIGN_SYSTEM_PART_TOKENS = { bar: 'bar', button: 'primary', page: 'page', message: 'error' } as const satisfies Record<string, DesignSystemColour>;

/** The text tokens and the backgrounds they are read on: each pair needs a contrast of at least 4.5 (WCAG AA). */
export const DESIGN_SYSTEM_CONTRAST_PAIRS: ReadonlyArray<readonly [DesignSystemColour, DesignSystemColour]> = [
  ['text', 'page'],
  ['text', 'surface'],
  ['muted', 'surface'],
  ['bar-text', 'bar'],
  ['primary-text', 'primary'],
  ['error-text', 'error'],
  ['success-text', 'success'],
];

/** The least contrast a text token has against its background. */
export const DESIGN_SYSTEM_MIN_CONTRAST = 4.5;

/** The most characters a note may hold (`propose_document` refuses more). */
export const DESIGN_SYSTEM_MAX_CHARS = 20_000;

/** Whether a knowledge file's name is the note's (`Design system`, or with `.md`), as both skills match it. */
export function isDesignSystemName(name: string): boolean {
  const n = name.trim();
  return n === DESIGN_SYSTEM_NOTE || n === `${DESIGN_SYSTEM_NOTE}.md`;
}

/** A design system as its note says it: what `designSystemOf` reads. */
export interface DesignSystem {
  /** The level-2 headings, in order (outside code fences). */
  sections: string[];
  /** Colour tokens to `#rrggbb` (lower case). */
  colours: Partial<Record<DesignSystemColour, string>>;
  /** Type tokens to their size in pixels and weight. */
  type: Record<string, { size: number; weight: number }>;
  /** Spacing tokens to pixels. */
  spacing: Record<string, number>;
  /** Shape tokens to their value as written (`4px`, `0 1px 2px rgba(0,0,0,.1)`, `none`). */
  shapes: Record<string, string>;
  /** Component headings to their `html` snippet. */
  components: Record<string, string>;
}

interface Line {
  text: string;
  /** The level-2 heading it is under (outside fences), or null before the first. */
  section: string | null;
  /** Inside a code fence. */
  fenced: boolean;
}

/** The note's lines, each with the section it is under and whether it is inside a code fence. */
function linesOf(markdown: string): Line[] {
  const out: Line[] = [];
  let fence: string | null = null;
  let section: string | null = null;
  for (const text of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const f = /^\s*(`{3,}|~{3,})/.exec(text)?.[1];
    if (f) {
      if (fence === null) fence = f[0]!.repeat(f.length);
      else if (f.startsWith(fence)) fence = null;
      out.push({ text, section, fenced: true });
      continue;
    }
    if (fence === null) {
      const h = /^## +(?! (?!$))(.*?(?!##|\s).|.)\s*(?:#+\s*)?$/.exec(text)?.[1];
      if (h !== undefined) section = h;
    }
    out.push({ text, section, fenced: fence !== null });
  }
  return out;
}

/** A list item that names a token: `` - `name`: value ``, with its value's text. */
const TOKEN_ITEM = /^\s*[-*+]\s+`([a-z0-9-]+)`\s*:\s*(?!\s(?!$))(.*\S|.)\s*$/i;

/**
 * Reads a design system note: its sections, the tokens of each section's list (`` - `token`: value ``) and the snippet
 * under each component's level-3 heading. Pure and lenient: a line it cannot read is left out, so a check of the result
 * (`designSystemProblems`) says what is missing.
 */
export function designSystemOf(markdown: string): DesignSystem {
  const lines = linesOf(markdown);
  const system: DesignSystem = { sections: [], colours: {}, type: {}, spacing: {}, shapes: {}, components: {} };
  for (const l of lines) if (!l.fenced && l.section !== null && /^## +/.test(l.text)) system.sections.push(l.section);
  for (const l of lines) {
    if (l.fenced) continue;
    const item = TOKEN_ITEM.exec(l.text);
    if (!item) continue;
    const token = item[1]!.toLowerCase();
    const value = item[2]!.replace(/`/g, '');
    if (l.section === 'Colours') {
      const hex = /#([0-9a-f]{6})\b/i.exec(value);
      if (hex && (DESIGN_SYSTEM_COLOURS as readonly string[]).includes(token)) system.colours[token as DesignSystemColour] = `#${hex[1]!.toLowerCase()}`;
    } else if (l.section === 'Type') {
      const size = /(?<!\d)(\d+(?:\.\d+)?)\s*px\b/i.exec(value);
      const weight = /\bweight\s+(\d{3})\b/i.exec(value);
      if (size && weight) system.type[token] = { size: Number(size[1]), weight: Number(weight[1]) };
    } else if (l.section === 'Spacing') {
      const px = /^(\d+(?:\.\d+)?)\s*px\b/i.exec(value);
      if (px) system.spacing[token] = Number(px[1]);
    } else if (l.section === 'Shapes') {
      system.shapes[token] = value.split(/,\s+(?=[a-z])/i)[0]!.trim();
    }
  }
  // a component: its level-3 heading under Components, then the first html fence after it
  let component: string | null = null;
  let snippet: string[] | null = null;
  for (const l of lines) {
    if (l.section !== 'Components') {
      component = null;
      continue;
    }
    const h3 = l.fenced ? null : /^### +(?! (?!$))(.*?(?!##|\s).|.)\s*(?:#+\s*)?$/.exec(l.text)?.[1];
    if (h3 !== undefined && h3 !== null) {
      component = h3;
      snippet = null;
      continue;
    }
    if (component === null) continue;
    const open = /^\s*(`{3,}|~{3,})\s*html\b/i.exec(l.text);
    if (snippet === null && open && !(component in system.components)) {
      snippet = [];
      continue;
    }
    if (snippet !== null) {
      if (/^\s*(`{3,}|~{3,})\s*$/.test(l.text)) {
        system.components[component] = snippet.join('\n');
        snippet = null;
        component = null;
        continue;
      }
      snippet.push(l.text);
    }
  }
  return system;
}

/** The relative luminance of a `#rrggbb` colour (WCAG 2). */
function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** The contrast ratio of two `#rrggbb` colours (1 to 21), as WCAG 2 counts it. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** The text tokens whose contrast with their background is under `DESIGN_SYSTEM_MIN_CONTRAST`, as `text on page (3.1)`. */
export function designSystemLowContrast(system: DesignSystem): string[] {
  const out: string[] = [];
  for (const [fg, bg] of DESIGN_SYSTEM_CONTRAST_PAIRS) {
    const a = system.colours[fg];
    const b = system.colours[bg];
    if (!a || !b) continue;
    const ratio = contrastRatio(a, b);
    if (ratio < DESIGN_SYSTEM_MIN_CONTRAST) out.push(`${fg} on ${bg} (${ratio.toFixed(1)})`);
  }
  return out;
}

/**
 * What a note misses of the format both skills agree on, as a reviewer would name it: the sections in order, every
 * colour token as `#rrggbb`, every type token with a size and a weight, every spacing and shape token, and a snippet
 * for each component. Empty for a note in the format.
 */
export function designSystemProblems(system: DesignSystem): string[] {
  const problems: string[] = [];
  const sections = system.sections.filter((s) => (DESIGN_SYSTEM_SECTIONS as readonly string[]).includes(s));
  if (sections.join('\n') !== DESIGN_SYSTEM_SECTIONS.join('\n')) problems.push(`the sections are not ${DESIGN_SYSTEM_SECTIONS.join(', ')}, in that order (it has: ${system.sections.join(', ') || 'none'})`);
  const missing = (want: readonly string[], have: Record<string, unknown>) => want.filter((t) => !(t in have));
  const colours = missing(DESIGN_SYSTEM_COLOURS, system.colours);
  if (colours.length > 0) problems.push(`colour tokens without a #rrggbb value: ${colours.join(', ')}`);
  const type = missing(DESIGN_SYSTEM_TYPE, system.type);
  if (type.length > 0) problems.push(`type tokens without a size in px and a weight: ${type.join(', ')}`);
  const spacing = missing(DESIGN_SYSTEM_SPACING, system.spacing);
  if (spacing.length > 0) problems.push(`spacing tokens without pixels: ${spacing.join(', ')}`);
  const shapes = missing(DESIGN_SYSTEM_SHAPES, system.shapes);
  if (shapes.length > 0) problems.push(`shape tokens missing: ${shapes.join(', ')}`);
  const components = missing(DESIGN_SYSTEM_COMPONENTS, system.components);
  if (components.length > 0) problems.push(`components without an html snippet: ${components.join(', ')}`);
  return problems;
}

/** The colour tokens as CSS custom properties on `:root` (`--page: #dde3ea;`), as the wireframe skill tells the agent to write them. */
export function designSystemCss(system: DesignSystem): string {
  const decls = DESIGN_SYSTEM_COLOURS.filter((t) => system.colours[t]).map((t) => `  --${t}: ${system.colours[t]};`);
  return `:root {\n${decls.join('\n')}\n}`;
}

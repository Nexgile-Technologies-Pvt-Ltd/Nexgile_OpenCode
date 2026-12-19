/**
 * UX-3 (#776): the built-in skill **Design system** and what Wireframe this requirement (version 3) must agree with it
 * on: the note's fixed name, its sections, its tokens and the parts of a wireframe that take them. `designSystemOf`
 * reads a note in that format, `designSystemProblems` names what one misses, `designSystemLowContrast` the text colours
 * too close to their background, `wireframeLayoutOf` (UX-2) reads a page's custom properties, and
 * `designSystemColourMisses` says which parts of a wireframe are not in the note's colours: the rubrics of both skills
 * score with them. platform-api's harness (test/skill-harness/builtin-skills.test.ts) runs both skills.
 */
import { describe, expect, it } from 'bun:test';
import { BUILTIN_SKILLS } from '../skills/builtin.ts';
import {
  contrastRatio,
  DESIGN_SYSTEM_COLOURS,
  DESIGN_SYSTEM_COMPONENTS,
  DESIGN_SYSTEM_NOTE,
  DESIGN_SYSTEM_PART_TOKENS,
  DESIGN_SYSTEM_SECTIONS,
  DESIGN_SYSTEM_SHAPES,
  DESIGN_SYSTEM_SOURCE,
  DESIGN_SYSTEM_SPACING,
  DESIGN_SYSTEM_TYPE,
  designSystemCss,
  designSystemLowContrast,
  designSystemOf,
  designSystemProblems,
  isDesignSystemName,
} from '../skills/design-system.ts';
import { DESIGN_SYSTEM_SCENARIO, designSystemColourMisses, WIREFRAME_REQUIREMENT_SOURCE, WIREFRAME_SCENARIO, wireframeLayoutOf } from '../skills/rubric-checks.ts';
import { readSkillFrontMatter, skillIssues } from '../skills.ts';

const skillOf = (source: string) => BUILTIN_SKILLS.find((s) => `builtin/${s.name}` === source)!;
const designSkill = skillOf(DESIGN_SYSTEM_SOURCE);
const wireframeSkill = skillOf(WIREFRAME_REQUIREMENT_SOURCE);

/** The note's template inside the skill: the fenced Markdown block that starts with `# Design system`. */
const template = /```markdown\n(# Design system\n[\s\S]*?)\n```\n/.exec(designSkill.markdown)?.[1] ?? '';

const READWELL = { page: '#dde3ea', surface: '#ffffff', text: '#111827', muted: '#4b5563', border: '#d1d5db', bar: '#1f3a5f', 'bar-text': '#ffffff', primary: '#0f766e', 'primary-text': '#ffffff', focus: '#1f3a5f', error: '#fee2e2', 'error-text': '#7f1d1d', success: '#dcfce7', 'success-text': '#14532d' } as const;

const SNIPPETS: Record<string, string> = {
  Button: '<style>.button{background:var(--primary);color:var(--primary-text);border-radius:var(--radius-s)}</style>\n<button class="button">Button</button>',
  Field: '<style>.field label{display:block;font-weight:600}.field input{border:var(--border-width) solid var(--border)}</style>\n<div class="field"><label for="f">Label</label><input id="f"></div>',
  Card: '<style>.card{background:var(--surface);border-radius:var(--radius-l);padding:var(--space-l)}</style>\n<div class="card">Card</div>',
  'Top bar': '<style>.bar{background:var(--bar);color:var(--bar-text)}</style>\n<header class="bar"><span>[logo]</span></header>',
  Message: '<style>.message{background:var(--error);color:var(--error-text)}</style>\n<p class="message" role="alert">Message</p>',
};

/** The template filled as the skill tells the agent: each colour token's value, a snippet under each component, the sources. */
function filled(colours: Partial<Record<string, string>> = READWELL): string {
  return template
    .split('\n')
    .map((line) => {
      const token = /^- `([a-z-]+)`: `#rrggbb`/.exec(line)?.[1];
      return token && colours[token] ? line.replace('#rrggbb', colours[token]!) : line;
    })
    .join('\n')
    .replace(/^### (.+)$/gm, (_, name: string) => `### ${name}\n\n\`\`\`html\n${SNIPPETS[name] ?? ''}\n\`\`\``)
    .replace('## Where it came from', '## Where it came from\n\n- The screens Profile screen.png and Change password screen.png.')
    .replace('## Not decided yet', '## Not decided yet\n\n- `success` and `success-text`: the screens show no success message.');
}

describe('the built-in skill Design system (UX-3)', () => {
  it('is in the catalogue: category design, version 1, not protected, with a rubric', () => {
    expect(skillIssues(readSkillFrontMatter(designSkill.markdown))).toEqual([]);
    const meta = readSkillFrontMatter(designSkill.markdown);
    expect([meta?.name, meta?.category, designSkill.version]).toEqual(['design-system', 'knowledge', 1]);
    expect(meta?.description?.length ?? 0).toBeLessThanOrEqual(1024);
    expect(wireframeSkill.version).toBe(3);
  });

  it('names the note exactly, looks for it before writing, and changes an existing one as suggestions, never a second note', () => {
    const text = designSkill.markdown;
    expect(text).toContain(`named exactly \`${DESIGN_SYSTEM_NOTE}\``);
    expect(text).toContain('`search_knowledge` with the query `"Design system"`');
    expect(text).toContain('`read_knowledge_file`');
    expect(text).toContain('`title`: `Design system`, exactly');
    expect(text).toContain('never propose a second one');
    expect(text).toContain('`suggest_spec_change`');
    expect(text).toContain('`kind: replace`');
    // its sources: the references of UX-2, and the accepted wireframes with read_wireframe
    for (const tool of ['read_chat_attachment', 'view_knowledge_image', 'read_web_page', 'list_spec_documents', 'read_spec_document', 'read_wireframe', 'propose_document']) expect(text).toContain(`\`${tool}\``);
    expect(text).toContain('`accepted: true`');
    expect(text).toContain('Never invent colours or components.');
    expect(text).toContain('never their logos or words');
  });

  it('its template has the sections in order, every token, and a heading for each component', () => {
    expect(template).not.toBe('');
    const system = designSystemOf(template);
    expect(system.sections).toEqual([...DESIGN_SYSTEM_SECTIONS]);
    for (const token of [...DESIGN_SYSTEM_COLOURS, ...DESIGN_SYSTEM_TYPE, ...DESIGN_SYSTEM_SPACING, ...DESIGN_SYSTEM_SHAPES]) expect(template).toContain(`- \`${token}\`: `);
    for (const name of DESIGN_SYSTEM_COMPONENTS) expect(template).toContain(`### ${name}\n`);
    // the template's colours are placeholders: none reads as a value until the agent fills it
    expect(system.colours).toEqual({});
    expect(Object.keys(system.type)).toEqual([...DESIGN_SYSTEM_TYPE]);
    expect(system.spacing).toEqual({ 'space-xs': 4, 'space-s': 8, 'space-m': 16, 'space-l': 24, 'space-xl': 32 });
    expect(system.shapes).toEqual({ 'radius-s': '6px', 'radius-l': '12px', 'border-width': '1px', shadow: '0 1px 3px rgba(15, 23, 42, 0.12)' });
  });

  it('filled as the skill says, the note has no problem and reads back its values', () => {
    const note = filled();
    const system = designSystemOf(note);
    expect(designSystemProblems(system)).toEqual([]);
    expect(system.colours).toEqual(READWELL);
    expect(system.type['heading-1']).toEqual({ size: 24, weight: 700 });
    expect(Object.keys(system.components)).toEqual([...DESIGN_SYSTEM_COMPONENTS]);
    expect(system.components.Button).toBe(SNIPPETS.Button!);
    expect(designSystemLowContrast(system)).toEqual([]);
    expect(note.length).toBeLessThan(20_000);
  });

  it('Wireframe this requirement looks for the note by the same name with the same tools and draws its parts with its tokens', () => {
    const text = wireframeSkill.markdown;
    expect(text).toContain('## 3. Use the project\'s design system');
    expect(text).toContain('`search_knowledge` with the query `"Design system"`');
    expect(text).toContain('exactly `Design system` (or `Design system.md`)');
    expect(text).toContain('Read it whole with `read_knowledge_file`');
    // each part a wireframe is scored on names its token
    expect(text).toContain("the page's background is `page`");
    expect(text).toContain("the top bar's `bar` with `bar-text`");
    expect(text).toContain("the main button's `primary` with `primary-text`");
    expect(text).toContain("an error message's `error` with `error-text`");
    expect(DESIGN_SYSTEM_PART_TOKENS).toEqual({ bar: 'bar', button: 'primary', page: 'page', message: 'error' });
    // the references the person gives still come first
    expect(text).toContain('References the person gives for this wireframe (section 2) come first');
    // the skill's section numbers are in order
    expect([...text.matchAll(/^## (\d+)\./gm)].map((m) => Number(m[1]))).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});

describe('designSystemOf and designSystemProblems', () => {
  it('names what a note misses: sections out of order, a token without a value, a type without a weight, a component without a snippet', () => {
    const broken = filled()
      .replace('- `primary`: `#0f766e`', '- `primary`: teal')
      .replace('- `label`: 14px, weight 600', '- `label`: 14px')
      .replace(/### Message\n\n```html\n[\s\S]*?\n```/, '### Message\n\nA red box.')
      .replace('## Shapes', '## Shape');
    expect(designSystemProblems(designSystemOf(broken))).toEqual([
      'the sections are not Colours, Type, Spacing, Shapes, Components, Where it came from, Not decided yet, in that order (it has: Colours, Type, Spacing, Shape, Components, Where it came from, Not decided yet)',
      'colour tokens without a #rrggbb value: primary',
      'type tokens without a size in px and a weight: label',
      'shape tokens missing: radius-s, radius-l, border-width, shadow',
      'components without an html snippet: Message',
    ]);
    expect(designSystemProblems(designSystemOf(''))[0]).toContain('it has: none');
  });

  it('is lenient on how a value is written (upper case, without backticks, a star list), and ignores tokens inside code', () => {
    const note = '# Design system\n\n## Colours\n\n* `page`: #DDE3EA, the page\n- `bar` : `#1F3A5F`\n- `unknown`: `#123456`\n\n```css\n- `primary`: `#ff0000`\n```\n\n## Type\n\n- `body`: 16 px, weight 400\n';
    const system = designSystemOf(note);
    expect(system.colours).toEqual({ page: '#dde3ea', bar: '#1f3a5f' });
    expect(system.type).toEqual({ body: { size: 16, weight: 400 } });
  });

  it('a component takes the first html block under its heading, and a heading inside a code block is no heading', () => {
    const note = '## Components\n\n### Button\n\nWords first.\n\n```html\n<button>Button</button>\n```\n\n```html\n<button>Second</button>\n```\n\n### Card\n\n```css\n.card{}\n```\n\n```html\n<div>Card</div>\n```\n\n## Where it came from\n\n```html\n### Field\n```\n';
    expect(designSystemOf(note).components).toEqual({ Button: '<button>Button</button>', Card: '<div>Card</div>' });
    expect(designSystemOf(note).sections).toEqual(['Components', 'Where it came from']);
  });

  it('isDesignSystemName takes the name with or without .md, and nothing else', () => {
    for (const name of ['Design system', 'Design system.md', ' Design system ']) expect({ name, ok: isDesignSystemName(name) }).toEqual({ name, ok: true });
    for (const name of ['design system', 'Design System', 'Design system v2', 'Our design system', '']) expect({ name, ok: isDesignSystemName(name) }).toEqual({ name, ok: false });
  });

  it('designSystemCss writes the colour tokens as custom properties on :root, in order', () => {
    expect(designSystemCss(designSystemOf(filled({ page: '#dde3ea', primary: '#0f766e' })))).toBe(':root {\n  --page: #dde3ea;\n  --primary: #0f766e;\n}');
  });
});

describe('contrast', () => {
  it('contrastRatio is WCAG 2: black on white 21, a colour on itself 1, symmetric', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#0f766e', '#0f766e')).toBe(1);
    expect(contrastRatio('#ffffff', '#0f766e')).toBeCloseTo(contrastRatio('#0f766e', '#ffffff'), 10);
    // white on Readwell's teal passes AA; a light grey on white does not
    expect(contrastRatio('#ffffff', '#0f766e')).toBeGreaterThan(4.5);
    expect(contrastRatio('#9ca3af', '#ffffff')).toBeLessThan(4.5);
  });

  it('designSystemLowContrast names each text token too close to its background, and skips a pair the note lacks', () => {
    const low = designSystemOf(filled({ ...READWELL, 'primary-text': '#5eead4', muted: '#d1d5db', success: undefined as unknown as string }));
    expect(designSystemLowContrast(low).map((s) => s.replace(/ \(.*\)$/, ''))).toEqual(['muted on surface', 'primary-text on primary']);
  });
});

describe('a wireframe drawn with the note (UX-3)', () => {
  const MESSAGE = WIREFRAME_SCENARIO.states.error;
  const page = (css: string, top = '<header class="bar"><span>[logo]</span></header>') =>
    `<!doctype html><html lang="en"><head><title>x</title><style>${css}</style></head><body>${top}<main class="card"><p class="banner" role="alert">${MESSAGE}</p><label for="e">Email</label><input id="e"><button class="primary">Sign in</button></main></body></html>`;
  const system = designSystemOf(filled());
  const vars = `:root{--page:#dde3ea;--bar:#1f3a5f;--primary:#0f766e;--error:#fee2e2}`;

  it('wireframeLayoutOf reads a background given as a custom property, its fallback, and one property naming another', () => {
    const layout = wireframeLayoutOf(page(`${vars} body{background:var(--page)} .bar{background-color:var(--bar)} .primary{background:var(--primary) } .banner{background:var(--missing, #fee2e2)}`), MESSAGE);
    expect(layout.colours).toEqual({ bar: ['#1f3a5f'], button: ['#0f766e'], page: ['#dde3ea'], message: ['#fee2e2'] });
    const nested = wireframeLayoutOf(page(`:root{--brand:#0f766e;--primary:var(--brand)} .primary{background:var(--primary)}`), MESSAGE);
    expect(nested.colours.button).toEqual(['#0f766e']);
    // a property the page never declares, without a fallback, gives no colour
    expect(wireframeLayoutOf(page('.primary{background:var(--nowhere)}'), MESSAGE).colours.button).toEqual([]);
  });

  it("designSystemColourMisses: none when the page uses the note's colours, by variables or literally; each part that differs, even slightly", () => {
    expect(designSystemColourMisses(wireframeLayoutOf(page(`${vars} body{background:var(--page)} .bar{background:var(--bar)} .primary{background:var(--primary)} .banner{background:var(--error)}`), MESSAGE), system)).toEqual([]);
    expect(designSystemColourMisses(wireframeLayoutOf(page('body{background:#DDE3EA} .bar{background:#1f3a5f} .primary{background:rgb(15, 118, 110)} .banner{background:#fee2e2}'), MESSAGE), system)).toEqual([]);
    // one step off on a channel is not the note's colour; a part with no background is named too
    const off = wireframeLayoutOf(page('body{background:#dde3eb} .bar{background:#1f3a5f} .primary{background:#2563eb}'), MESSAGE);
    expect(designSystemColourMisses(off, system)).toEqual(['button (primary #0f766e; the page has #2563eb)', 'page (page #dde3ea; the page has #dde3eb)', 'message (error #fee2e2; the page has none)']);
    // without a top bar the bar is not asked for
    const noBar = wireframeLayoutOf(page('body{background:#dde3ea} .primary{background:#0f766e} .banner{background:#fee2e2}', ''), MESSAGE);
    expect(designSystemColourMisses(noBar, system)).toEqual([]);
    // a note without a token of a part says so
    expect(designSystemColourMisses(noBar, designSystemOf('## Colours\n\n- `page`: `#dde3ea`\n'))).toEqual(['button (the note has no primary colour)', 'message (the note has no error colour)']);
  });

  it("the scenario's colours are UX-2's screens'", () => {
    expect(DESIGN_SYSTEM_SCENARIO.colours).toEqual({ bar: WIREFRAME_SCENARIO.references.colours.bar, primary: WIREFRAME_SCENARIO.references.colours.button, page: WIREFRAME_SCENARIO.references.colours.page, error: WIREFRAME_SCENARIO.references.colours.message });
  });
});

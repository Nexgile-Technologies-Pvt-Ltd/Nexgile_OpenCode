/**
 * The artifacts guide, the type guides and the starter templates (ART-15, #248).
 *
 * The text lives in files the agent can also read on disk, synced to
 * `~/.nexgile-opencode/docs/` with the other bundled docs (`docs/index.ts`):
 *
 * - `resources/docs/artifacts.md`: the page contract, the design guide, the
 *   process, diagrams, accessibility, the kit and the tokens.
 * - `resources/docs/artifact-types/<type>.md`: one guide per artifact type,
 *   each with its content format, its rules and three good examples.
 * - `resources/docs/artifact-templates/<name>.html`: the eighteen designed
 *   templates (ART-53, `design-templates.ts`), each on a design style and
 *   `kit:ui.css`, keeping the contract in light and dark at 390 and 1280 px.
 *
 * `artifactQuickstart(type)` is what `create_artifact { type }` returns when it
 * is called with only a type (ART-13, #246): that type's guide, and nothing is
 * made. It reads the same files, so the tool and the files never drift
 * (`__tests__/guides.test.ts`).
 *
 * Node-only (reads files). Model-facing text, so English and not translated.
 */

import { existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { ARTIFACT_TYPES, isArtifactType, type ArtifactType } from '@nexgile/core/types';
import { getBundledAssetsDir } from '../utils/paths.ts';
import { AI_LOOKS_TO_AVOID_TEXT, designGuideMarkdown, lookRulesFor, type LookRulesType } from './design-guide.ts';
import { ARTIFACT_KIT_GUIDANCE, kitFileOf } from './kit-catalog.ts';
import { DESIGN_STYLE_IDS, designStylesBriefMarkdown, designStylesCatalogMarkdown, getDesignStyle, type DesignStyle } from './design-styles.ts';
import { DESIGN_TEMPLATES, designTemplatesBriefMarkdown, designTemplatesCatalogMarkdown, getDesignTemplate } from './design-templates.ts';
import { APP_STARTERS, appStarterFile, getAppStarter } from './app-starters.ts';
import {
  ARTIFACT_CHART_PALETTE_SIZE,
  ARTIFACT_COLOR_TOKEN_NAMES,
  ARTIFACT_COLOR_TOKENS,
  ARTIFACT_STATIC_TOKENS,
  type ArtifactColorToken,
} from './design-tokens.ts';

/** Every artifact type has a guide: the record's types (ART-07, #240), in the guide's order. */
export const ARTIFACT_GUIDE_TYPES = ARTIFACT_TYPES;

export type ArtifactGuideType = ArtifactType;

/** The designed templates, by file name without `.html` (ART-53). */
export const ARTIFACT_TEMPLATE_NAMES: readonly string[] = DESIGN_TEMPLATES.map(t => t.id);

export type ArtifactTemplateName = string;

/** Paths inside the docs folder (POSIX separators, as `getBundledDocs` keys them). */
export const ARTIFACTS_GUIDE_FILE = 'artifacts.md';
export const artifactTypeGuideFile = (type: ArtifactGuideType): string => `artifact-types/${type}.md`;
export const artifactTemplateFile = (name: ArtifactTemplateName): string => `artifact-templates/${name}.html`;

/**
 * Types whose quickstart carries the whole artifacts guide too: they are pages (the contract applies in full).
 * A `data` artifact is JSON the app draws (ART-34), not a page.
 */
const PAGE_TYPES: ReadonlySet<ArtifactGuideType> = new Set(['html']);

export const isArtifactGuideType = isArtifactType;

/** A template's id, an earlier starter name (`report`, `one-pager`, …) or its gallery name. */
export function isArtifactTemplateName(value: unknown): value is ArtifactTemplateName {
  return typeof value === 'string' && !!getDesignTemplate(value);
}

export interface ArtifactGuideOptions {
  /** The bundled docs folder. Defaults to the app's `resources/docs`. */
  docsDir?: string;
}

/** What `create_artifact` was asked for besides the type (ART-54): a template's source, or a style's card. */
export interface ArtifactQuickstartRequest {
  template?: string;
  style?: string;
}

function docsDirOf(options: ArtifactGuideOptions): string {
  const dir = options.docsDir ?? getBundledAssetsDir('docs');
  if (!dir) throw new Error('The bundled docs folder was not found, so the artifacts guide cannot be read.');
  return dir;
}

/**
 * A guide file's text with LF line ends. A checkout made with Git's `core.autocrlf` (the default of Git
 * for Windows) writes the docs with CRLF, and the sections are found by `\n## <heading>\n`: with CRLF the
 * html quickstart failed and the agent got the short fallback instead of the 25 KB guide.
 */
export function normalizeGuideText(text: string): string {
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function readDoc(relativePath: string, options: ArtifactGuideOptions): string {
  const path = join(docsDirOf(options), ...relativePath.split('/'));
  if (!existsSync(path)) throw new Error(`The artifacts guide file ${relativePath} is missing from the app.`);
  return normalizeGuideText(readFileSync(path, 'utf-8'));
}

/** The whole artifacts guide (`artifacts.md`). */
export function getArtifactsGuide(options: ArtifactGuideOptions = {}): string {
  return readDoc(ARTIFACTS_GUIDE_FILE, options);
}

/** One type's guide, exactly as its file has it. */
export function getArtifactTypeGuide(type: ArtifactGuideType, options: ArtifactGuideOptions = {}): string {
  if (!isArtifactGuideType(type)) throw new Error(`Unknown artifact type "${String(type)}".`);
  return readDoc(artifactTypeGuideFile(type), options);
}

/** One starter app's TSX (ART-72), exactly as its file has it. */
export function getAppStarterSource(name: string, options: ArtifactGuideOptions = {}): string {
  const starter = typeof name === 'string' ? getAppStarter(name) : undefined;
  if (!starter) throw new Error(`Unknown starter app "${String(name)}". Starters: ${APP_STARTERS.map(item => item.id).join(', ')}.`);
  return readDoc(appStarterFile(starter.id), options);
}

/**
 * The types of what an app imports, as the app guide names them (`kit:app/nexgile-ui.d.ts`): the props of each
 * component and the hooks. The kit is in no folder the agent knows, so they are read with `create_artifact { type:
 * "app", template }`, as a starter is; a real model searched the whole disk for them.
 */
export const APP_KIT_TYPE_FILES: readonly string[] = ['app/nexgile-ui.d.ts', 'app/nexgile-artifact.d.ts'];

function appKitTypes(file: string, options: ArtifactGuideOptions): string {
  const known = APP_KIT_TYPE_FILES.find(item => item === file.toLowerCase());
  if (!known) throw new Error(`"kit:${file}" is served to the page and not read here. The types of what an app imports are: ${APP_KIT_TYPE_FILES.map(item => `kit:${item}`).join(', ')}.`);
  const kit = options.docsDir ? join(options.docsDir, '..', 'artifact-kit') : getBundledAssetsDir('artifact-kit');
  const path = kit && join(kit, ...known.split('/'));
  if (!path || !existsSync(path)) throw new Error(`kit:${known} is missing from the app.`);
  return [`TYPES kit:${known}. Nothing is made yet.`, '', normalizeGuideText(readFileSync(path, 'utf-8'))].join('\n');
}

/** One template's HTML, exactly as its file has it. Earlier starter names read the template that replaced them. */
export function getArtifactTemplate(name: ArtifactTemplateName, options: ArtifactGuideOptions = {}): string {
  const template = typeof name === 'string' ? getDesignTemplate(name) : undefined;
  if (!template) throw new Error(`Unknown template "${String(name)}". Templates: ${ARTIFACT_TEMPLATE_NAMES.join(', ')}.`);
  return readDoc(artifactTemplateFile(template.id), options);
}

/**
 * The blocks of `artifacts.md` that are written from code, so the guide and the
 * rest of the app say the same thing: the design look UI Designer reads (ART-06,
 * #239) and the kit's contents (ART-09, #242). `scripts/sync-artifacts-guide.ts`
 * rewrites them; a unit test fails when the file is behind.
 */
/** What each `--art-*` colour token is for, in the guide's words. */
const ARTIFACT_TOKEN_ROLES: Readonly<Record<ArtifactColorToken, string>> = {
  paper: 'The page background (set it on `body`).',
  well: 'A recessed surface: a code block, a figure, a table header.',
  ink: 'Body text and headings.',
  'ink-muted': 'Secondary text: captions, dates, axis labels.',
  rule: 'Borders and dividers.',
  accent: 'The one accent: links, the focus ring, the first chart series.',
  'accent-ink': 'Text on an accent fill.',
  'accent-soft': 'A tinted background for a highlight or a selected row.',
  focus: 'The keyboard focus ring.',
  danger: 'Errors and losses.',
  'danger-soft': 'A tinted background behind an error.',
  skeleton: 'A placeholder while something loads.',
  'chart-1': 'Chart series, in this order.',
  'chart-2': '',
  'chart-3': '',
  'chart-4': '',
  'chart-5': '',
  'chart-6': '',
  'chart-7': '',
  'chart-8': '',
  'shadow-sm': 'A small lift: a card, a menu.',
  'shadow-md': 'A larger lift: a popover, a dialog.',
};

/**
 * The guide's "Design tokens" list, written from `ARTIFACT_COLOR_TOKENS` and `ARTIFACT_STATIC_TOKENS`
 * (ART-12): the same names and values `kit:artifact-theme.css` and the app's own renderers use.
 */
export function artifactTokensGuideMarkdown(): string {
  const colours = ARTIFACT_COLOR_TOKEN_NAMES.filter(name => !name.startsWith('shadow-'))
  const chart = Array.from({ length: ARTIFACT_CHART_PALETTE_SIZE }, (_, index) => `chart-${index + 1}`)
  const rows = colours
    .filter(name => !chart.includes(name) || name === 'chart-1')
    .map(name => {
      if (name === 'chart-1') {
        const light = chart.map(token => `\`${ARTIFACT_COLOR_TOKENS.light[token as ArtifactColorToken]}\``).join(' ');
        const dark = chart.map(token => `\`${ARTIFACT_COLOR_TOKENS.dark[token as ArtifactColorToken]}\``).join(' ');
        return `| \`--art-chart-1\` … \`--art-chart-${ARTIFACT_CHART_PALETTE_SIZE}\` | ${ARTIFACT_TOKEN_ROLES['chart-1']} | ${light} | ${dark} |`;
      }
      const token = name as ArtifactColorToken;
      return `| \`--art-${token}\` | ${ARTIFACT_TOKEN_ROLES[token]} | \`${ARTIFACT_COLOR_TOKENS.light[token]}\` | \`${ARTIFACT_COLOR_TOKENS.dark[token]}\` |`;
    });
  const shadows = ARTIFACT_COLOR_TOKEN_NAMES.filter(name => name.startsWith('shadow-'))
    .map(name => `\`--art-${name}\` (${ARTIFACT_TOKEN_ROLES[name].replace(/\.$/, '').toLowerCase()})`);
  const statics = (prefix: string) => Object.entries(ARTIFACT_STATIC_TOKENS)
    .filter(([name]) => name.startsWith(prefix))
    .map(([name, value]) => `\`--art-${name}\` ${value}`)
    .join(', ');
  return [
    '| Token | For | Light | Dark |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
    `- Shadows: ${shadows.join(', ')}; a different value in each theme.`,
    `- Type: \`--art-font-display\` (titles only), \`--art-font-text\`, \`--art-font-mono\`; sizes ${statics('size-')}; line height \`--art-leading\` ${ARTIFACT_STATIC_TOKENS.leading} (\`--art-leading-tight\` ${ARTIFACT_STATIC_TOKENS['leading-tight']} for headings); reading width \`--art-measure\` ${ARTIFACT_STATIC_TOKENS.measure}.`,
    `- Spacing: ${statics('space-')}.`,
    `- Radii: ${statics('radius-')}. Motion: \`--art-duration\` ${ARTIFACT_STATIC_TOKENS.duration} with \`--art-ease\`, only inside \`@media (prefers-reduced-motion: no-preference)\`.`,
  ].join('\n');
}

export const ARTIFACTS_GUIDE_GENERATED_BLOCKS: Record<string, { source: string; text: () => string }> = {
  'design-look': { source: '@nexgile/shared/artifacts/design-guide (designGuideMarkdown), the same text UI Designer reads', text: () => designGuideMarkdown().trimEnd() },
  kit: { source: '@nexgile/shared/artifacts/kit-catalog (ARTIFACT_KIT_GUIDANCE), the list the kit is checked against', text: () => ARTIFACT_KIT_GUIDANCE.trimEnd() },
  tokens: { source: '@nexgile/shared/artifacts/design-tokens (ARTIFACT_COLOR_TOKENS, ARTIFACT_STATIC_TOKENS), the tokens kit:artifact-theme.css and the app\'s renderers use', text: artifactTokensGuideMarkdown },
  styles: { source: '@nexgile/shared/artifacts/design-styles (DESIGN_STYLES), the styles the kit ships as kit:styles/<id>.css', text: designStylesCatalogMarkdown },
  templates: { source: '@nexgile/shared/artifacts/design-templates (DESIGN_TEMPLATES), the files in ~/.nexgile-opencode/docs/artifact-templates/', text: designTemplatesCatalogMarkdown },
};

/** `text` with every generated block rewritten from its source. Throws when a block's markers are missing. */
export function withGeneratedGuideBlocks(text: string): string {
  let out = text;
  for (const [name, block] of Object.entries(ARTIFACTS_GUIDE_GENERATED_BLOCKS)) {
    const start = `<!-- generated:${name}:start -->`;
    const end = `<!-- generated:${name}:end -->`;
    const from = out.indexOf(start);
    const to = out.indexOf(end);
    if (from < 0 || to < from) throw new Error(`The artifacts guide has no generated block "${name}".`);
    const body = [
      start,
      `<!-- Written from ${block.source}. Do not edit by hand: run \`bun run scripts/sync-artifacts-guide.ts\`. -->`,
      '',
      block.text(),
      '',
      end,
    ].join('\n');
    out = out.slice(0, from) + body + out.slice(to + end.length);
  }
  return out;
}

/**
 * The most a page quickstart may be (ART-54, #291): read whole, under the session's large-response
 * limit (12,000 tokens), so the model never gets a summary of it instead (#297).
 */
export const PAGE_QUICKSTART_MAX_BYTES = 25 * 1024;

/**
 * One `## ` section of the artifacts guide, from its heading up to the next section or generated block.
 * `until` cuts it earlier, at the first line starting with that text.
 */
export function artifactsGuideSection(guide: string, heading: string, until?: string): string {
  const start = guide.indexOf(`\n## ${heading}\n`);
  if (start < 0) throw new Error(`The artifacts guide has no section "${heading}".`);
  const rest = guide.slice(start + 1);
  const ends = [rest.indexOf('\n## ', 3), rest.indexOf('\n<!-- generated:'), until ? rest.indexOf(`\n${until}`) : -1].filter(at => at > 0);
  return (ends.length ? rest.slice(0, Math.min(...ends)) : rest).trimEnd();
}

/** Where the rest of the artifacts guide is, for a page quickstart: it is reference, not pasted (ART-54). */
const ARTIFACTS_GUIDE_REFERENCE = `The rest of the artifacts guide is reference: read ~/.nexgile-opencode/docs/artifacts.md when you need one of its sections: Fundamentals for every page (complete at rest, real content, numbers), The process (plan, build, look once), Diagrams, Accessibility, The bundled kit (charts, maths, diagrams, code highlighting and fonts with their kit: addresses), Design tokens (the --art-* set), Design styles and templates, the viewer, export, versions, editing, comments, page capabilities and policy. The templates' own files are in ~/.nexgile-opencode/docs/artifact-templates/ (catalog.json lists them).`;

/**
 * What `create_artifact` returns when it is called with only a type: the
 * type's guide. A page type (html) leads with the design brief and keeps the
 * page contract from the artifacts guide; the rest of that guide is named as
 * reference, not pasted (ART-54), so the whole answer stays under
 * `PAGE_QUICKSTART_MAX_BYTES`. Nothing is made.
 */
export function artifactQuickstart(type: ArtifactGuideType, options: ArtifactGuideOptions & ArtifactQuickstartRequest = {}): string {
  if (options.template !== undefined) return artifactTemplateQuickstart(type, options.template, options);
  if (options.style !== undefined) return artifactStyleQuickstart(options.style);
  const typeGuide = getArtifactTypeGuide(type, options);
  const header = [
    `GUIDE FOR A ${type.toUpperCase()} ARTIFACT (type "${type}")`,
    `Nothing is made yet. Write the ${type} by this guide, then call create_artifact again with type "${type}", a name of 2 to 4 words, a one-sentence description, a one-word icon and the content.`,
  ].join('\n');
  if (PAGE_TYPES.has(type)) {
    const contract = artifactsGuideSection(getArtifactsGuide(options), 'The page contract', '**How the app looks at it');
    return [header, artifactDesignBrief(), typeGuide, `FROM THE ARTIFACTS GUIDE\n${contract}`, ARTIFACTS_GUIDE_REFERENCE].join('\n\n');
  }
  return [
    header,
    typeGuide,
    ...(LOOK_RULES_TYPES.has(type) ? [lookRulesFor(type as LookRulesType)] : []),
    'The artifacts guide (~/.nexgile-opencode/docs/artifacts.md) holds the rules every type shares: name, description and icon, the design guide, diagrams and accessibility.',
  ].join('\n\n');
}

/** The visual types whose quickstart carries the design guide's palette rule and looks to avoid (html: the brief). */
const LOOK_RULES_TYPES: ReadonlySet<ArtifactGuideType> = new Set<LookRulesType>(['slides', 'design', 'app', 'data']);

/**
 * The design brief (ART-54, #291): what a page artifact's quickstart says first, short enough to read
 * whole. It sets the bar and points at the styles and templates, which carry the design.
 */
export function artifactDesignBrief(): string {
  return `DESIGN BRIEF: read this first
The bar: the page should look like a finished product from a design team, as good as the best artifacts any assistant makes. It starts from a template's structure and a style fit for the subject, filled with the request's real content, and it gets each of these right:
- Hierarchy: eyebrow, display headline, lead, then sections; one thing per section is the loudest.
- Spacing: the style's scale (--space-1 to --space-9), generous sections, never an ad-hoc gap.
- Surfaces and depth: cards, panels and wells on the paper with the style's radii and shadows; alternate section grounds (ui-section--alt, --accent).
- Colour: the accent for the one action and the key figure, chart colours for data, soft tints for highlights, always through tokens. Make the style this subject's own: set --accent, --accent-2, --accent-soft, --accent-ink and --chart-1 to 3 from the subject's world (a kayak firm's tide blue and gorse) on :root and in both dark blocks, every text 4.5:1 on its ground (--accent-ink on --accent too); name the palette in one line of your reply. Colours the person named win.
- Imagery: inline SVG illustrations, diagrams and sparklines, and the style's gradients (--hero, --mesh, --glow); nothing from the network.
- Icons: Lucide from kit:icons.js (<i data-lucide="name">), in a ui-icon or beside words; never emoji.
- Controls: the kit's inputs, toggle groups, tabs, modal and toasts (kit:ui.css, kit:ui.js), never your own input CSS.
- Data as components (KPI cards, charts, tables, timelines), never paragraphs of numbers. Only figures the request or a source gives: no delta, target, comparison or trend unless given (drop the template's slot), and a takeaway true of every given number.

Steps:
1. Pick the template closest to the request (table below) and get its source: create_artifact { type: "html", template: "<template>" }. Nothing is made by that call.
2. Link first the style that fits subject and reader (table below; kit:styles/<style>.css); a template's is only an example. create_artifact { type: "html", style: "<style>" } describes one; the html guide below lists every kit:ui.css component. The kit's files are served to the page, not kept in any folder: never search the disk for them.
3. Replace every word and number with the request's own. Keep the components and the rhythm, drop sections the request has nothing for, add the ones it needs. Charts: keep the script and change only the JSON.
4. Make it: create_artifact with type "html", a name of 2 to 4 words, a one-sentence description, an icon and the content. Look at the render check once.

Choosing:
- A dashboard, KPI cards, a header or hero, a landing page, a report page, an app screen or any other page to look at: html on a template, even when the numbers were given in the message. A data artifact is only for numbers that refresh from a source or a file the person keeps.
- Several design options (headers, heroes, cards, layouts): one page, each option in its own framed panel labelled A, B, C, each with a different layout and treatment (headers-showcase does this).
- Variety: two requests in a chat get different templates or styles unless the person asked for the same look.
- Never: plain paragraphs and bullet lists for something meant to be designed, every section the same card grid, a colour written in place, a font or script from the network, the AI look (${AI_LOOKS_TO_AVOID_TEXT}).

Styles (kit:styles/<style>.css, then kit:ui.css, <body class="ui">):
${designStylesBriefMarkdown()}

Templates (~/.nexgile-opencode/docs/artifact-templates/<template>.html):
${designTemplatesBriefMarkdown()}`;
}

/**
 * \`create_artifact { type, template }\`: for html, a designed template's source with what to do with it;
 * for app, a starter app's TSX (ART-72).
 */
export function artifactTemplateQuickstart(type: ArtifactGuideType, name: string, options: ArtifactGuideOptions = {}): string {
  if (type === 'app') return appStarterQuickstart(name, options);
  const template = getDesignTemplate(name);
  if (!template) {
    // A starter app's name asked for as an html template: say where it is
    if (getAppStarter(name)) throw new Error(`"${name}" is a starter app: call create_artifact with type "app" and template "${getAppStarter(name)!.id}".`);
    throw new Error(`Unknown template "${name}". Templates: ${ARTIFACT_TEMPLATE_NAMES.join(', ')}.`);
  }
  // An app returned above with its starter; a design template is an html page only
  if (type !== 'html') throw new Error(`Templates are html pages: call create_artifact with type "html" and template "${template.id}".`);
  return [
    `TEMPLATE ${template.id} (${template.name}, style ${template.style}). Nothing is made yet.`,
    `Use it for: ${template.useFor}. Layout: ${template.layout}.`,
    'Make the page from it: keep the structure, components and the chart script; replace every word, number and name with the request\'s own (never ship this example content, and drop a delta, target or comparison the request does not give); remove sections the request has nothing for and add what it needs; link the style that suits this subject and reader (the "' + template.style + '" link is only the example it is shown in, and any of the twelve works with this markup). Keep the contract: <title> of 2 to 4 words, the description meta, `body { background: var(--paper); }`, no colour written in place. Then call create_artifact with type "html", a name, a description, an icon and the content.',
    '',
    getArtifactTemplate(template.id, options),
  ].join('\n');
}

/** \`create_artifact { type: "app", template }\`: a starter app's TSX with what to do with it (ART-72), or the types of what an app imports. */
export function appStarterQuickstart(name: string, options: ArtifactGuideOptions = {}): string {
  const kitFile = kitFileOf(name);
  if (kitFile) return appKitTypes(kitFile, options);
  const starter = getAppStarter(name);
  if (!starter) throw new Error(`Unknown starter app "${name}". Starters: ${APP_STARTERS.map(item => item.id).join(', ')}.`);
  return [
    `STARTER APP ${starter.id} (${starter.name}). Nothing is made yet.`,
    `Use it for: ${starter.useFor}. Layout: ${starter.layout}.`,
    `Make the app from it: keep the structure, the components and the states (empty, error, done); replace every word, number, name and example row with the request's own (never ship this example content, mark data you make up as example, and drop a delta or target the person did not give); drop parts the request has no use for and add what it needs. Change the first line to the style that suits this subject and reader: "${starter.style}" is only the example it is shown in. Then call create_artifact with type "app", a name, a description, an icon and the content.`,
    '',
    getAppStarterSource(starter.id, options),
  ].join('\n');
}

/** A page's or template's visible text, one line per text node (scripts and styles left out). */
function visibleLines(html: string): string[] {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, '\n')
    .replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&#39;|&rsquo;/g, "'")
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim());
}

/** A template's example sentences, per template: its text of 28 characters or more. */
const exampleSentenceCache = new Map<string, readonly string[]>();

/**
 * The template's example sentences still on a page (verbatim, 28 characters or more), for the
 * page's check: a real model kept "Status for the steering group, Friday 20 November 2026." from
 * the status report template in 3 of 3 runs. Templates that cannot be read are skipped.
 */
export function leftTemplateText(html: string, options: ArtifactGuideOptions = {}): string[] {
  const page = ` ${visibleLines(html).join(' ').replace(/\s+/g, ' ')} `;
  const left: string[] = [];
  for (const template of DESIGN_TEMPLATES) {
    const key = `${options.docsDir ?? ''}\u0000${template.id}`;
    let sentences = exampleSentenceCache.get(key);
    if (!sentences) {
      try {
        sentences = [...new Set(visibleLines(getArtifactTemplate(template.id, options)).filter((line) => line.length >= 28))];
        exampleSentenceCache.set(key, sentences);
      } catch {
        // Not cached: the docs may be found on a later call (the assets root is set at startup)
        sentences = [];
      }
    }
    for (const sentence of sentences) if (page.includes(sentence) && !left.includes(sentence)) left.push(sentence);
  }
  return left;
}

function styleCard(style: DesignStyle): string {
  const colours = (theme: 'light' | 'dark') => {
    const c = style[theme];
    return `paper ${c.paper}, surface ${c.surface}, ink ${c.ink}, accent ${c.accent}, accent-2 ${c.accent2}`;
  };
  return [
    `STYLE ${style.id} (${style.name}): kit:styles/${style.id}.css`,
    `Feel: ${style.mood}`,
    `Use it for: ${style.useFor}.`,
    `Type: ${style.fonts.display} for display (weight ${style.fonts.displayWeight}), ${style.fonts.text} for text, ${style.fonts.mono} for figures and code; the style loads them itself.`,
    `Shape: radii ${style.radius.sm}/${style.radius.md}/${style.radius.lg} px, ${style.shadow} shadows, ${style.density} spacing, ${style.motif} motif.`,
    `Colours, light: ${colours('light')}. Dark: ${colours('dark')}. Use them through the tokens (var(--accent) …), never as values.`,
    'Link it first, then kit:ui.css, and set <body class="ui">. Templates on it: ' + (DESIGN_TEMPLATES.filter(t => t.style === style.id).map(t => t.id).join(', ') || 'none, but every template works on it') + '.',
  ].join('\n');
}

/** \`create_artifact { type: "html", style }\`: one style's card. */
export function artifactStyleQuickstart(name: string): string {
  const style = getDesignStyle(name);
  if (!style) throw new Error(`Unknown style "${name}". Styles: ${DESIGN_STYLE_IDS.join(', ')}.`);
  return `${styleCard(style)}\n\nNothing is made yet.`;
}

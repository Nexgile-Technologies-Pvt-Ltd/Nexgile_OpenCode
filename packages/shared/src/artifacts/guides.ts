/**
 * The artifacts guide, the type guides and the starter templates (ART-15, #248).
 *
 * The text lives in files the agent can also read on disk, synced to
 * `~/.nexgile/docs/` with the other bundled docs (`docs/index.ts`):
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
import { designGuideMarkdown } from './design-guide.ts';
import { ARTIFACT_KIT_GUIDANCE } from './kit-catalog.ts';
import { designStylesCatalogMarkdown } from './design-styles.ts';
import { DESIGN_TEMPLATES, designTemplatesCatalogMarkdown, getDesignTemplate } from './design-templates.ts';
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

function docsDirOf(options: ArtifactGuideOptions): string {
  const dir = options.docsDir ?? getBundledAssetsDir('docs');
  if (!dir) throw new Error('The bundled docs folder was not found, so the artifacts guide cannot be read.');
  return dir;
}

function readDoc(relativePath: string, options: ArtifactGuideOptions): string {
  const path = join(docsDirOf(options), ...relativePath.split('/'));
  if (!existsSync(path)) throw new Error(`The artifacts guide file ${relativePath} is missing from the app.`);
  return readFileSync(path, 'utf-8');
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
  templates: { source: '@nexgile/shared/artifacts/design-templates (DESIGN_TEMPLATES), the files in ~/.nexgile/docs/artifact-templates/', text: designTemplatesCatalogMarkdown },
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
 * What `create_artifact` returns when it is called with only a type: the
 * type's guide, and for a page type the whole artifacts guide after it.
 * Nothing is made.
 */
export function artifactQuickstart(type: ArtifactGuideType, options: ArtifactGuideOptions = {}): string {
  const typeGuide = getArtifactTypeGuide(type, options);
  const header = [
    `GUIDE FOR A ${type.toUpperCase()} ARTIFACT (type "${type}")`,
    `Nothing is made yet. Write the ${type} by this guide, then call create_artifact again with type "${type}", a name of 2 to 4 words, a one-sentence description, a one-word icon and the content.`,
  ].join('\n');
  if (PAGE_TYPES.has(type)) {
    return [header, typeGuide, getArtifactsGuide(options)].join('\n\n');
  }
  return [
    header,
    typeGuide,
    'The artifacts guide (~/.nexgile/docs/artifacts.md) holds the rules every type shares: name, description and icon, the design guide, diagrams and accessibility.',
  ].join('\n\n');
}

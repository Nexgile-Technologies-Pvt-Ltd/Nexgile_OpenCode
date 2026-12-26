/**
 * ART-15 (#248): the artifacts guide, the type guides and the starter templates.
 *
 * - every type's guide is what `create_artifact { type }` returns (quickstart), read from its file;
 * - each type guide has a content format, rules and three examples;
 * - nothing in the guide, the type guides or the templates points at the network;
 * - the five templates keep the page contract (a static reading of the ART-19 rules:
 *   tokens in light and both dark blocks, body background, gutter, viewport, name,
 *   description, kit-only fonts and scripts, no dialogs, size). The render half (overflow,
 *   contrast, console errors at 390 and 1280 px, light and dark) is the e2e
 *   `artifacts-templates.e2e.ts`.
 */
import { describe, expect, it } from 'bun:test';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  APP_KIT_TYPE_FILES,
  ARTIFACT_GUIDE_TYPES,
  ARTIFACT_TEMPLATE_NAMES,
  artifactDesignBrief,
  artifactQuickstart,
  artifactsGuideSection,
  artifactTemplateFile,
  artifactTokensGuideMarkdown,
  artifactTypeGuideFile,
  getArtifactTemplate,
  getArtifactTypeGuide,
  getArtifactsGuide,
  isArtifactTemplateName,
  leftTemplateText,
  PAGE_QUICKSTART_MAX_BYTES,
  withGeneratedGuideBlocks,
} from '../guides.ts';
import { AI_LOOKS_TO_AVOID, designGuideMarkdown, lookRulesFor } from '../design-guide.ts';
import { DESIGN_STYLE_IDS, DESIGN_STYLES, designStyleCss } from '../design-styles.ts';
import { DESIGN_TEMPLATE_CATEGORIES, DESIGN_TEMPLATES, DESIGN_TEMPLATES_CATALOG_FILE, designTemplatesCatalogJson } from '../design-templates.ts';
import { ARTIFACT_COLOR_TOKEN_NAMES, ARTIFACT_COLOR_TOKENS, ARTIFACT_STATIC_TOKENS, artifactThemeCss } from '../design-tokens.ts';
import { ARTIFACT_KIT_FONTS, ARTIFACT_KIT_GUIDANCE, ARTIFACT_KIT_LIBRARIES } from '../kit-catalog.ts';
import { DOC_REFS, loadBundledDocsFrom } from '../../docs/index.ts';
import { APP_STARTERS, appStarterFile } from '../app-starters.ts';
import { ARTIFACT_KIT_APP_LIBRARIES } from '../kit-catalog.ts';
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources';

const DOCS_DIR = join(AGENT_RESOURCES_ROOT, 'resources', 'docs');
const options = { docsDir: DOCS_DIR };
const read = (rel: string) => readFileSync(join(DOCS_DIR, ...rel.split('/')), 'utf-8');

/** The kit's font families (ART-09, #242), as `kit:fonts/<family>.css`. */
const KIT_FONT_FAMILIES = ARTIFACT_KIT_FONTS.map(font => /^fonts\/([\w-]+)\.css$/.exec(font.file)![1]!);
const KIT_LIBRARY_FILES: string[] = Object.values(ARTIFACT_KIT_LIBRARIES).flatMap(library => [...library.files]);

describe('the generated blocks of the guide', () => {
  it('match their sources (run scripts/sync-artifacts-guide.ts when this fails)', () => {
    const guide = read('artifacts.md');
    expect(withGeneratedGuideBlocks(guide)).toBe(guide);
  });

  it('carry the design look UI Designer reads and the kit list, verbatim', () => {
    const guide = read('artifacts.md');
    expect(guide).toContain(designGuideMarkdown().trimEnd());
    expect(guide).toContain(ARTIFACT_KIT_GUIDANCE);
  });

  it("name the design styles' tokens, each of which every style sets", () => {
    const named = /under the same names in every style \(([^)]+)\)/.exec(ARTIFACT_KIT_GUIDANCE)![1]!;
    const names = named.match(/--[\w-]+(?:…--[\w-]+|(?:\|\w+)+)?/g)!.flatMap(token => {
      const range = /^(--\w+-)(\d)…--\w+-(\d)$/.exec(token);
      if (range) return Array.from({ length: Number(range[3]) }, (_, i) => `${range[1]}${i + 1}`);
      const [first, ...others] = token.split('|');
      return [first!, ...others.map(size => first!.replace(/\w+$/, size))];
    });
    expect(names).toEqual(expect.arrayContaining(['--paper', '--ink-muted', '--chart-8', '--space-9', '--radius-pill', '--shadow-lg']));
    for (const style of DESIGN_STYLES) {
      const root = /:root \{[^}]*\}/.exec(designStyleCss(style))![0];
      expect(names.filter(name => !root.includes(`\t${name}: `))).toEqual([]);
    }
  });

  it('name every --art-* token with its light and dark value, as kit:artifact-theme.css has them', () => {
    const guide = read('artifacts.md');
    const section = guide.slice(guide.indexOf('## Design tokens'), guide.indexOf('## Starter templates'));
    expect(section).toContain(artifactTokensGuideMarkdown());
    for (const name of ARTIFACT_COLOR_TOKEN_NAMES) {
      if (name.startsWith('chart-') && name !== 'chart-1') continue;
      expect(section).toContain(`--art-${name}`);
      if (name.startsWith('shadow-')) continue;
      expect(section).toContain(`\`${ARTIFACT_COLOR_TOKENS.light[name]}\``);
      expect(section).toContain(`\`${ARTIFACT_COLOR_TOKENS.dark[name]}\``);
    }
    for (const name of Object.keys(ARTIFACT_STATIC_TOKENS)) expect(section).toContain(`--art-${name}`);
    // And the stylesheet the guide points at declares each one
    const css = artifactThemeCss();
    for (const name of [...ARTIFACT_COLOR_TOKEN_NAMES, ...Object.keys(ARTIFACT_STATIC_TOKENS)]) expect(css).toContain(`--art-${name}:`);
  });

  it('refuses a guide that lost a block', () => {
    expect(() => withGeneratedGuideBlocks('# Artifacts guide\n')).toThrow('generated block');
  });
});

describe('type guides and quickstart', () => {
  it('has a guide file for every artifact type', () => {
    const files = readdirSync(join(DOCS_DIR, 'artifact-types')).filter(f => f.endsWith('.md')).sort();
    expect(files).toEqual([...ARTIFACT_GUIDE_TYPES].map(t => `${t}.md`).sort());
  });

  for (const type of ARTIFACT_GUIDE_TYPES) {
    it(`create_artifact { type: "${type}" } returns the ${type} guide from its file`, () => {
      const file = read(artifactTypeGuideFile(type));
      expect(getArtifactTypeGuide(type, options)).toBe(file);
      const quickstart = artifactQuickstart(type, options);
      expect(quickstart).toContain(`type "${type}"`);
      expect(quickstart).toContain('Nothing is made yet.');
      expect(quickstart).toContain(file);
    });

    it(`the ${type} guide has a content format, rules and three examples`, () => {
      const guide = read(artifactTypeGuideFile(type));
      expect(guide.startsWith('# ')).toBe(true);
      expect(guide).toContain('\n## Content format\n');
      expect(guide).toContain('\n## Rules\n');
      const examples = guide.slice(guide.indexOf('\n## Examples\n'));
      expect(guide).toContain('\n## Examples\n');
      expect(examples.match(/^### \d\. /gm)?.length).toBe(3);
    });
  }

  it('gives a page type its guide, the design brief and the page contract under 25 KB, the rest of the artifacts guide as reference (ART-54)', () => {
    const guide = getArtifactsGuide(options);
    const html = artifactQuickstart('html', options);
    expect(Buffer.byteLength(html, 'utf8')).toBeLessThan(PAGE_QUICKSTART_MAX_BYTES);
    expect(PAGE_QUICKSTART_MAX_BYTES).toBe(25 * 1024);
    expect(html).not.toContain(guide);
    expect(html).toContain(getArtifactTypeGuide('html', options));
    expect(html).toContain(artifactDesignBrief());
    // The contract, word for word, without the render check's paragraph (the tool result explains that)
    const contract = artifactsGuideSection(guide, 'The page contract', '**How the app looks at it');
    expect(contract.startsWith('## The page contract')).toBe(true);
    expect(contract).toContain('**Size.**');
    expect(contract).toContain('**How the app checks it.**');
    expect(contract).not.toContain('render check');
    expect(html).toContain(contract);
    expect(html).toContain('~/.nexgile-opencode/docs/artifacts.md');
    // Order: what to do first, then the type, then the contract
    expect(html.indexOf('DESIGN BRIEF')).toBeLessThan(html.indexOf('# HTML artifacts'));
    expect(html.indexOf('# HTML artifacts')).toBeLessThan(html.indexOf('## The page contract'));
    for (const type of ['data', 'doc', 'slides', 'design'] as const) {
      expect(artifactQuickstart(type, options)).not.toContain('## The page contract');
      expect(artifactQuickstart(type, options)).toContain('~/.nexgile-opencode/docs/artifacts.md');
    }
  });

  it('carries the design guide\'s palette rule and looks to avoid into every visual quickstart', () => {
    // The audit found no quickstart with the palette rule and only design with one of the nine looks to avoid
    for (const type of ['slides', 'design', 'app'] as const) {
      const out = artifactQuickstart(type, options);
      expect(out, type).toContain(lookRulesFor(type));
      for (const look of AI_LOOKS_TO_AVOID) expect(out, `${type}: ${look}`).toContain(look);
      expect(out, type).toMatch(/Palette: the person's colours first|Palette: the `\/\/ @style` line/);
    }
    // A dashboard's layout is the app's: only its style choice is the model's
    expect(artifactQuickstart('data', options)).toContain(lookRulesFor('data'));
    expect(lookRulesFor('data')).not.toContain('Avoid the AI look');
    for (const type of ['doc', 'code', 'sheet', 'mermaid'] as const) expect(artifactQuickstart(type, options), type).not.toContain('THE LOOK');
    // The html quickstart has them in its brief instead, with the subject's own accent tokens
    const brief = artifactDesignBrief();
    for (const look of AI_LOOKS_TO_AVOID) expect(brief, look).toContain(look);
    expect(brief).toContain("Make the style this subject's own: set --accent, --accent-2, --accent-soft, --accent-ink and --chart-1 to 3");
    expect(brief).toContain('name the palette in one line of your reply');
  });

  it('keeps every figure the person did not give off a dashboard (delta, target, comparison, trend)', () => {
    // Live runs showed "+3% vs September", "above the 6.8% target" and "+8.9% vs Q2" from figures given with no comparison
    expect(artifactDesignBrief()).toContain('no delta, target, comparison or trend unless given');
    expect(getArtifactTypeGuide('data', options)).toContain('**No delta, target, comparison or trend the person did not give**');
    expect(getArtifactTypeGuide('app', options)).toContain('**No figure the person did not give.**');
    expect(artifactQuickstart('html', { ...options, template: 'dashboard-analytics' })).toContain('drop a delta, target or comparison the request does not give');
    expect(artifactQuickstart('app', { ...options, template: 'dashboard-interactive' })).toContain('drop a delta or target the person did not give');
  });

  it('sends figures given once to html or app and screens to html, so the type does not change from run to run', () => {
    // DeepSeek made the same dashboard request a data artifact in one run and html in the next, and a phone screen a design
    const data = getArtifactTypeGuide('data', options);
    expect(data).toContain('Figures given once (in the message, a pasted table) are not a `data` artifact, even when the request says "dashboard"');
    expect(data).toContain('template: "dashboard-interactive"');
    const design = getArtifactTypeGuide('design', options);
    expect(design).toContain('A screen is not a design');
    expect(design).not.toContain('screens of an app');
    expect(design).not.toContain('### 1. A phone app screen');
    expect(artifactDesignBrief()).toContain('an app screen or any other page to look at: html on a template');
  });

  it('asks for a memo\'s header lines as a list, so they do not run together', () => {
    expect(getArtifactTypeGuide('doc', options)).toContain("A memo's or letter's header lines (To, From, Date, Subject) as a list");
  });

  it('leads a page quickstart with the design brief, which lists every style and template', () => {
    const guide = artifactQuickstart('html', options);
    expect(guide.indexOf('DESIGN BRIEF')).toBeLessThan(guide.indexOf('# HTML artifacts'));
    for (const name of ARTIFACT_TEMPLATE_NAMES) expect(artifactDesignBrief()).toContain(`\`${name}\``);
    for (const id of DESIGN_STYLE_IDS) expect(artifactDesignBrief()).toContain(`\`${id}\``);
    expect(artifactDesignBrief().length).toBeLessThan(16_000);
  });

  it('returns a template\'s source for type html and template, and nothing else', () => {
    const out = artifactQuickstart('html', { ...options, template: 'kpi-cards' });
    expect(out.startsWith('TEMPLATE kpi-cards (KPI cards, style executive). Nothing is made yet.')).toBe(true);
    expect(out).toContain(getArtifactTemplate('kpi-cards', options));
    // The source comes back exactly as the file has it, at the end of the answer
    for (const name of ARTIFACT_TEMPLATE_NAMES) {
      const file = read(`artifact-templates/${name}.html`);
      expect(artifactQuickstart('html', { ...options, template: name }).endsWith(`\n\n${file}`), name).toBe(true);
    }
    expect(out).not.toContain('DESIGN BRIEF');
    expect(artifactQuickstart('html', { ...options, template: 'dashboard' })).toContain('TEMPLATE dashboard-analytics');
    expect(() => artifactQuickstart('html', { ...options, template: 'poster' })).toThrow('Unknown template "poster"');
    expect(() => artifactQuickstart('slides', { ...options, template: 'kpi-cards' })).toThrow('Templates are html pages');
  });

  it('returns a starter app\'s TSX for type app and template, and tells html where a starter app is (ART-72)', () => {
    for (const starter of APP_STARTERS) {
      const file = read(appStarterFile(starter.id));
      const out = artifactQuickstart('app', { ...options, template: starter.id });
      expect(out.startsWith(`STARTER APP ${starter.id} (${starter.name}). Nothing is made yet.`), starter.id).toBe(true);
      expect(out, starter.id).toContain(`"${starter.style}" is only the example it is shown in`);
      expect(out.endsWith(`\n\n${file}`), starter.id).toBe(true);
      expect(Buffer.byteLength(out, 'utf8'), starter.id).toBeLessThan(PAGE_QUICKSTART_MAX_BYTES);
    }
    // The same name is an html template and a starter app: the type picks which
    expect(artifactQuickstart('app', { ...options, template: 'tool-tracker' })).toContain('STARTER APP tool-tracker');
    expect(artifactQuickstart('html', { ...options, template: 'tool-tracker' })).toContain('TEMPLATE tool-tracker');
    expect(() => artifactQuickstart('html', { ...options, template: 'quiz' })).toThrow('"quiz" is a starter app: call create_artifact with type "app" and template "quiz"');
    expect(() => artifactQuickstart('app', { ...options, template: 'kpi-cards' })).toThrow('Unknown starter app "kpi-cards". Starters: tool-calculator, tool-tracker, dashboard-interactive, quiz, form-wizard.');
  });

  it('returns the types of what an app imports, by the names the app guide gives them', () => {
    const guide = read(artifactTypeGuideFile('app'));
    for (const file of APP_KIT_TYPE_FILES) {
      expect(guide, file).toContain(`create_artifact { type: "app", template: "kit:${file}" }`);
      const out = artifactQuickstart('app', { ...options, template: `kit:${file}` });
      expect(out.startsWith(`TYPES kit:${file}. Nothing is made yet.`), file).toBe(true);
      expect(out, file).toContain('export declare function ');
      // Read whole: under the session's large-response limit (12,000 tokens), counted at three characters each
      expect(out.length / 3, file).toBeLessThan(12_000);
    }
    expect(() => artifactQuickstart('app', { ...options, template: 'kit:app/react.mjs' })).toThrow('The types of what an app imports are: kit:app/nexgile-ui.d.ts, kit:app/nexgile-artifact.d.ts.');
  });

  it('the app guide says when to choose app, names every starter and the exact versions of what an app imports, under 25 KB (ART-72)', () => {
    const guide = read(artifactTypeGuideFile('app'));
    expect(guide).toContain('\n## App or html\n');
    for (const starter of APP_STARTERS) expect(guide, starter.id).toContain(`| \`${starter.id}\` | ${starter.useFor} |`);
    for (const library of Object.values(ARTIFACT_KIT_APP_LIBRARIES)) {
      expect(guide, library.package).toContain(`\`${library.package}\` ${library.version}`);
    }
    for (const style of DESIGN_STYLE_IDS) expect(guide, style).toContain(`\`${style}\``);
    for (const rule of ['Complete at rest', 'Example data is marked', 'Phone width', 'No network', 'Never `alert`', 'Nothing is written as the page loads']) {
      expect(guide, rule).toContain(rule);
    }
    expect(Buffer.byteLength(artifactQuickstart('app', options), 'utf8')).toBeLessThan(PAGE_QUICKSTART_MAX_BYTES);
  });

  it('describes a style for type html and style', () => {
    const out = artifactQuickstart('html', { ...options, style: 'Midnight' });
    expect(out).toContain('STYLE midnight (Midnight): kit:styles/midnight.css');
    expect(out).toContain('dashboard-executive, pricing-tiers');
    expect(() => artifactQuickstart('html', { ...options, style: 'neon' })).toThrow('Unknown style "neon"');
  });

  it('refuses a type or template it does not know', () => {
    expect(() => getArtifactTypeGuide('poster' as never, options)).toThrow('Unknown artifact type "poster"');
    expect(() => getArtifactTemplate('landing' as never, options)).toThrow('Unknown template "landing"');
  });

  it('the artifacts guide links every type guide and template it ships with', () => {
    const guide = getArtifactsGuide(options);
    for (const type of ARTIFACT_GUIDE_TYPES) expect(guide).toContain(`~/.nexgile-opencode/docs/${artifactTypeGuideFile(type)}`);
    for (const name of ARTIFACT_TEMPLATE_NAMES) expect(guide).toContain(`\`${name}\``);
    expect(guide).toContain('~/.nexgile-opencode/docs/artifact-templates/<template>.html');
    expect(DOC_REFS.artifacts).toBe('~/.nexgile-opencode/docs/artifacts.md');
  });

  it('the guide names the contract checks: 390 and 1280 px, both dark blocks, 5 MB, kit only', () => {
    const guide = getArtifactsGuide(options);
    for (const text of [
      '**390 px**', '**1280 px**', '@media (prefers-color-scheme: dark)', ':root:not([data-theme="light"])',
      ':root[data-theme="dark"]', 'color-scheme: dark', '**5 MB**', 'max(16px, env(safe-area-inset-left, 0px))',
      'No `alert`, `confirm` or `prompt`', 'A name of 2 to 4 words', 'A description of one sentence', 'An icon of one generic word',
    ]) expect(guide).toContain(text);
  });
});

describe('no network address anywhere in the guides', () => {
  // XML namespace names are identifiers, not addresses the page loads.
  const NAMESPACES = /http:\/\/www\.w3\.org\/(2000\/svg|1999\/xlink)/g;
  const files = [
    'artifacts.md',
    ...ARTIFACT_GUIDE_TYPES.map(artifactTypeGuideFile),
    ...ARTIFACT_TEMPLATE_NAMES.map(artifactTemplateFile),
  ];
  for (const file of files) {
    it(`${file} has no http(s) address`, () => {
      const text = read(file).replace(NAMESPACES, '');
      expect(text.match(/https?:/gi) ?? []).toEqual([]);
      expect(text).not.toMatch(/\/\/(cdn|fonts|unpkg|cdnjs)\./i);
    });
  }
});

describe('the bundled docs sync carries the subfolders', () => {
  it('loads artifact-types/ and artifact-templates/ with POSIX keys', () => {
    const docs = loadBundledDocsFrom(DOCS_DIR);
    expect(docs['artifacts.md']).toBe(read('artifacts.md'));
    for (const type of ARTIFACT_GUIDE_TYPES) expect(docs[artifactTypeGuideFile(type)]).toBeDefined();
    for (const name of ARTIFACT_TEMPLATE_NAMES) expect(docs[artifactTemplateFile(name)]).toBeDefined();
  });

  it('goes one folder deep and no further', () => {
    const dir = mkdtempSync(join(tmpdir(), 'docs-sync-'));
    mkdirSync(join(dir, 'a', 'b'), { recursive: true });
    writeFileSync(join(dir, 'top.md'), 'top');
    writeFileSync(join(dir, 'a', 'one.md'), 'one');
    writeFileSync(join(dir, 'a', 'b', 'two.md'), 'two');
    expect(loadBundledDocsFrom(dir)).toEqual({ 'top.md': 'top', 'a/one.md': 'one' });
  });
});

// ---------------------------------------------------------------------------
// The designed templates against the page contract (static half).
// ---------------------------------------------------------------------------

const COLOUR_LITERAL = /#[0-9a-f]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|oklch|oklab|lab|lch)\(/gi;

/** `--name: value;` declarations inside one CSS block body. */
function tokens(block: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out.set(m[1]!, m[2]!.trim());
  return out;
}

/** The body of the first rule whose selector matches, braces balanced. */
function ruleBody(css: string, selector: RegExp): string | null {
  const m = selector.exec(css);
  if (!m) return null;
  let i = css.indexOf('{', m.index) + 1;
  const start = i;
  let depth = 1;
  while (i < css.length && depth > 0) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}') depth--;
    i++;
  }
  return css.slice(start, i - 1);
}

function contractFindings(html: string): string[] {
  const findings: string[] = [];
  const need = (ok: boolean, what: string) => { if (!ok) findings.push(what); };

  need(/^<!doctype html>/i.test(html), 'starts with <!doctype html>');
  need(/<html lang="[a-z-]+">/i.test(html), '<html lang>');
  need(/<meta charset="utf-8">/i.test(html), 'charset meta');
  need(/<meta name="viewport" content="width=device-width, initial-scale=1">/.test(html), 'viewport meta');
  need(Buffer.byteLength(html) <= 5 * 1024 * 1024, 'at most 5 MB');

  const title = /<title>([^<]+)<\/title>/.exec(html);
  need(!!title && html.indexOf('<title>') < 8192, '<title> in the first 8 KB');
  const words = title ? title[1]!.trim().split(/\s+/).length : 0;
  need(words >= 2 && words <= 4, `name of 2 to 4 words (got ${words})`);
  need(!!title && !/[:—–]/.test(title[1]!), 'name is not "Name: explanation"');
  const description = /<meta name="description" content="([^"]+)">/.exec(html)?.[1] ?? '';
  need(/^[^.!?]+[.!?]$/.test(description), 'description of one sentence');

  const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m => m[1]!);
  need(styles.length === 1, 'one inline <style>');
  const css = styles.join('\n');

  // A page on a design style takes its tokens, dark blocks and gutter from the kit (design-styles.test.ts
  // checks every style in light and dark); its own <style> still writes no colour and sets the body ground.
  const style = /<link rel="stylesheet" href="kit:styles\/([\w-]+)\.css">/.exec(html)?.[1];
  if (style) {
    need(DESIGN_STYLE_IDS.includes(style as never), `a design style the kit has (${style})`);
    need(html.indexOf(`kit:styles/${style}.css`) < html.indexOf('kit:ui.css'), 'the style is linked before kit:ui.css');
    need(/<body class="ui">/.test(html), '<body class="ui">');
    need(/class="ui-container/.test(html), 'content inside .ui-container (the side gutter)');
  }

  const light = ruleBody(css, /(^|\n)\s*:root\s*\{/);
  const mediaDark = ruleBody(css, /@media \(prefers-color-scheme: dark\)\s*\{/);
  const mediaRoot = mediaDark ? ruleBody(mediaDark, /:root:not\(\[data-theme="light"\]\)\s*\{/) : null;
  const attrDark = ruleBody(css, /:root\[data-theme="dark"\]\s*\{/);
  if (!style) {
    need(!!light, 'light tokens on bare :root');
    need(!!mediaRoot, 'dark tokens under @media (prefers-color-scheme: dark) on :root:not([data-theme="light"])');
    need(!!attrDark, 'dark tokens on :root[data-theme="dark"]');
  }
  if (light && mediaRoot && attrDark) {
    const lt = tokens(light);
    const md = tokens(mediaRoot);
    const ad = tokens(attrDark);
    need(/color-scheme:\s*dark/.test(mediaRoot) && /color-scheme:\s*dark/.test(attrDark), 'color-scheme: dark in both dark blocks');
    const colourTokens = [...lt].filter(([, v]) => COLOUR_LITERAL.test(v) && (COLOUR_LITERAL.lastIndex = 0, true)).map(([k]) => k);
    COLOUR_LITERAL.lastIndex = 0;
    for (const name of colourTokens) {
      need(md.has(name), `${name} has a dark value in the media block`);
      need(ad.has(name), `${name} has a dark value in the [data-theme="dark"] block`);
    }
    for (const name of [...md.keys(), ...ad.keys()]) need(lt.has(name), `${name} is declared on bare :root before a dark block redefines it`);
    need(JSON.stringify([...md]) === JSON.stringify([...ad]), 'both dark blocks hold the same values');
  }

  // Every colour outside the three token blocks is a var(): strip the token blocks, then look.
  let rest = css;
  for (const block of [light, mediaDark, attrDark]) if (block) rest = rest.replace(block, '');
  const literals = (rest.match(COLOUR_LITERAL) ?? []).filter(Boolean);
  need(literals.length === 0, `no colour written in place in CSS (found ${literals.join(', ')})`);
  const markup = html.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<script[\s\S]*?<\/script>/g, '');
  const inline = [...markup.matchAll(/\s(?:style|fill|stroke|color|bgcolor)="([^"]*)"/g)].map(m => m[1]!).filter(v => COLOUR_LITERAL.test(v) && (COLOUR_LITERAL.lastIndex = 0, true));
  COLOUR_LITERAL.lastIndex = 0;
  need(inline.length === 0, `no colour written in markup (found ${inline.join(', ')})`);

  const body = ruleBody(css, /(^|\n)\s*body\s*\{/) ?? '';
  need(/background:\s*var\(--[\w-]+\)/.test(body), 'body background from a token');
  if (!style) need(body.includes('padding-left: max(16px, env(safe-area-inset-left, 0px))') && body.includes('padding-right: max(16px, env(safe-area-inset-right, 0px))'), 'side gutter on body');
  need(!/padding:\s/.test(body), 'body vertical padding as padding-block (no padding shorthand)');

  // Fixed widths over 390 px only inside a scrolling box or a max-width.
  for (const m of css.matchAll(/(?<![-\w])(min-width|width):\s*(\d+)px/g)) {
    if (Number(m[2]) <= 390) continue;
    const before = css.slice(0, m.index);
    const selector = before.slice(before.lastIndexOf('}') + 1).trim();
    need(/table|svg/.test(selector), `fixed ${m[1]} ${m[2]}px only on a table or diagram in its own scrolling box (${selector})`);
  }

  for (const m of html.matchAll(/<(?:link|script)\b[^>]*\b(?:href|src)="([^"]+)"/g)) {
    const url = m[1]!;
    if (/^kit:styles\/[\w-]+\.css$/.test(url)) continue;
    const font = /^kit:fonts\/([\w-]+)\.css$/.exec(url);
    need(font ? KIT_FONT_FAMILIES.includes(font[1]!) : KIT_LIBRARY_FILES.includes(url.replace(/^kit:/, '')) && url.startsWith('kit:'), `loads only from the kit (${url})`);
  }
  need(!/\b(alert|confirm|prompt)\s*\(|window\.print\s*\(|\.click\(\)\s*;?\s*\/\/\s*download/.test(html), 'no dialogs, printing or self-started downloads');
  need(!/\b(fetch|XMLHttpRequest|WebSocket|EventSource)\b/.test(html), 'no network calls');
  need(!/\b(localStorage|sessionStorage|indexedDB)\b/.test(html), 'no browser storage');
  need(!/<(iframe|object|embed)\b/i.test(html), 'no embedded frames');
  return findings;
}

describe('the designed templates keep the page contract', () => {
  it('ships exactly the catalog\'s templates', () => {
    expect(ARTIFACT_TEMPLATE_NAMES.length).toBe(18);
    const files = readdirSync(join(DOCS_DIR, 'artifact-templates')).filter(file => file.endsWith('.html')).sort();
    expect(files).toEqual([...ARTIFACT_TEMPLATE_NAMES].map(n => `${n}.html`).sort());
    // Beside them only the catalog and the starter apps (ART-72)
    const others = readdirSync(join(DOCS_DIR, 'artifact-templates')).filter(file => !file.endsWith('.html')).sort();
    expect(others).toEqual(['catalog.json', ...APP_STARTERS.map(starter => appStarterFile(starter.id).split('/')[1]!)].sort());
  });

  it('has at least 18 templates in at least 9 categories on at least 6 styles (ART-53)', () => {
    expect(DESIGN_TEMPLATES.length).toBeGreaterThanOrEqual(18);
    expect(new Set(DESIGN_TEMPLATES.map(t => t.category)).size).toBeGreaterThanOrEqual(9);
    expect(new Set(DESIGN_TEMPLATES.map(t => t.style)).size).toBeGreaterThanOrEqual(6);
    for (const category of new Set(DESIGN_TEMPLATES.map(t => t.category))) {
      expect(DESIGN_TEMPLATE_CATEGORIES.some(c => c.id === category), category).toBe(true);
    }
  });

  it('catalog.json says for each template its category, style, use and file, as design-templates.ts has them (run bun run artifacts:design-kit when this fails)', () => {
    const text = read(DESIGN_TEMPLATES_CATALOG_FILE);
    expect(text).toBe(designTemplatesCatalogJson());
    const catalog = JSON.parse(text) as { templates: Array<{ id: string; category: string; style: string; useFor: string; file: string }>; aliases: Record<string, string> };
    expect(catalog.templates.map(t => t.id)).toEqual([...ARTIFACT_TEMPLATE_NAMES]);
    for (const entry of catalog.templates) {
      expect(entry.category && entry.style && entry.useFor, entry.id).toBeTruthy();
      expect(read(entry.file)).toBe(getArtifactTemplate(entry.id, options));
    }
    // The five starter names of ART-15 stay addressable
    expect(Object.keys(catalog.aliases).sort()).toEqual(['comparison', 'dashboard', 'one-pager', 'report', 'tracker']);
    // ART-72: the starter apps, each with its file
    const apps = (JSON.parse(text) as { apps: Array<{ id: string; type: string; file: string }> }).apps;
    expect(apps.map(app => app.id)).toEqual(APP_STARTERS.map(starter => starter.id));
    for (const app of apps) expect(app.type === 'app' && read(app.file).includes('export default function App()'), app.id).toBe(true);
    for (const [old, id] of Object.entries(catalog.aliases)) expect(getArtifactTemplate(old, options)).toBe(getArtifactTemplate(id, options));
  });

  for (const name of ARTIFACT_TEMPLATE_NAMES) {
    it(`${name}.html has no contract finding`, () => {
      expect(contractFindings(getArtifactTemplate(name, options))).toEqual([]);
    });
  }

  it('the templates use every design style, each the style its catalog entry names', () => {
    const looks = ARTIFACT_TEMPLATE_NAMES.map(name => /kit:styles\/([\w-]+)\.css/.exec(getArtifactTemplate(name, options))?.[1]);
    expect(looks).toEqual(DESIGN_TEMPLATES.map(t => t.style));
    expect(new Set(looks).size).toBe(DESIGN_STYLE_IDS.length);
  });

  it('every template is a different page: no two share a title or a layout', () => {
    const titles = ARTIFACT_TEMPLATE_NAMES.map(name => /<title>([^<]+)<\/title>/.exec(getArtifactTemplate(name, options))![1]);
    expect(new Set(titles).size).toBe(titles.length);
    expect(new Set(DESIGN_TEMPLATES.map(t => t.layout)).size).toBe(DESIGN_TEMPLATES.length);
  });

  it('the earlier starter names still read a template', () => {
    expect(getArtifactTemplate('dashboard', options)).toBe(getArtifactTemplate('dashboard-analytics', options));
    expect(getArtifactTemplate('one-pager', options)).toBe(getArtifactTemplate('brief-proposal', options));
    for (const name of ['report', 'comparison', 'tracker']) expect(isArtifactTemplateName(name)).toBe(true);
  });

  it('a chart block holds JSON the drawing script can read', () => {
    for (const name of ARTIFACT_TEMPLATE_NAMES) {
      const html = getArtifactTemplate(name, options);
      for (const m of html.matchAll(/data-chart[^>]*>\s*<script type="application\/json">([\s\S]*?)<\/script>/g)) {
        const spec = JSON.parse(m[1]!);
        expect(['bar', 'line', 'area', 'donut'], name).toContain(spec.type);
      }
      if (html.includes('data-chart')) expect(html, name).toContain('function drawCharts()');
    }
  });

  it('the contract check catches what it is meant to catch', () => {
    const good = getArtifactTemplate('report-findings', options);
    expect(contractFindings(good)).toEqual([]);
    expect(contractFindings(good.replace('<title>Checkout Drop-off Study</title>', '<title>Report</title>'))).toContain('name of 2 to 4 words (got 1)');
    expect(contractFindings(good.replace('  body { background: var(--paper); }', '  body { background: var(--paper); }\n  h1 { color: #ff0000; }')).some(f => f.startsWith('no colour written in place'))).toBe(true);
    expect(contractFindings(good.replace('kit:styles/paper.css', 'kit:styles/neon.css'))).toContain('a design style the kit has (neon)');
    expect(contractFindings(good.replace('<body class="ui">', '<body>'))).toContain('<body class="ui">');
    expect(contractFindings(good.replace('kit:ui.css', 'https://cdn.example/ui.css'))).toContain('loads only from the kit (https://cdn.example/ui.css)');
    expect(contractFindings(good.replace('</main>', '<script>alert(1)</script></main>'))).toContain('no dialogs, printing or self-started downloads');
  });
});

describe('the template example text left on a page', () => {
  const docsDir = join(AGENT_RESOURCES_ROOT, 'resources', 'docs');

  it('names a template sentence still on the page, across tags and entities, and nothing for the page\'s own words', () => {
    expect(leftTemplateText('<main><p class="ui-muted">Status for the steering group, Friday 20 November 2026.</p></main>', { docsDir }))
      .toEqual(['Status for the steering group, Friday 20 November 2026.']);
    expect(leftTemplateText('<p>Status for the steering\n   group, Friday 20 November 2026.</p>', { docsDir }))
      .toEqual(['Status for the steering group, Friday 20 November 2026.']);
    expect(leftTemplateText('<h1>Billing revamp</h1><p>Status for the finance leads, Monday 23 November 2026.</p>', { docsDir })).toEqual([]);
    // Text in a script or a style is not page text
    expect(leftTemplateText('<script>const s = "Status for the steering group, Friday 20 November 2026."</script>', { docsDir })).toEqual([]);
  });

  it('finds each template\'s own sentences in that template', () => {
    for (const name of ARTIFACT_TEMPLATE_NAMES) {
      expect(leftTemplateText(getArtifactTemplate(name, { docsDir }), { docsDir }).length).toBeGreaterThan(0);
    }
  });

  it('gives nothing when the templates cannot be read', () => {
    expect(leftTemplateText('<p>Status for the steering group, Friday 20 November 2026.</p>', { docsDir: join(tmpdir(), 'no-such-docs') })).toEqual([]);
  });
});

describe('docs checked out with CRLF line ends (Git for Windows core.autocrlf)', () => {
  /** A copy of the bundled docs with every line ending in CRLF, as a Windows checkout writes them. */
  function crlfDocs(): string {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-crlf-docs-'));
    const copy = (from: string, to: string) => {
      mkdirSync(to, { recursive: true });
      for (const name of readdirSync(from, { withFileTypes: true })) {
        if (name.isDirectory()) copy(join(from, name.name), join(to, name.name));
        else writeFileSync(join(to, name.name), readFileSync(join(from, name.name), 'utf-8').replace(/\n/g, '\r\n'));
      }
    };
    copy(DOCS_DIR, dir);
    return dir;
  }

  it('reads the same guides, so the html quickstart is the whole guide, not the short note', () => {
    const docsDir = crlfDocs();
    for (const type of ARTIFACT_GUIDE_TYPES) {
      expect(artifactQuickstart(type, { docsDir })).toBe(artifactQuickstart(type, options));
    }
    expect(artifactQuickstart('html', { docsDir }).length).toBeGreaterThan(20_000);
    expect(getArtifactTemplate('landing-product', { docsDir })).not.toContain('\r');
  });
});

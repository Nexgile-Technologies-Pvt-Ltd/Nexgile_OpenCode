import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  classifyEars,
  criterionToProperty,
  deriveProperties,
  detectPbtFramework,
  parsePropertiesDoc,
  parseRequirements,
  preparePropertyTests,
} from '../property-tests.ts';
import { loadSpec } from '../storage.ts';

const dirs: string[] = [];
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-pbt-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const REQUIREMENTS = `# Requirements Document

## Introduction

A shopping cart.

## Requirements

### Requirement 1: Add items

**User Story:** As a shopper, I want to add items, so that I can buy them.

#### Acceptance Criteria

1. WHEN the shopper adds an item THEN THE cart SHALL contain that item
2. IF the quantity is zero or negative THEN THE cart SHALL reject the item
   with a validation error
3. THE cart SHALL never hold more than 99 units of one item

### Requirement 2: Totals

#### Acceptance Criteria

1. WHILE the cart is not empty THE cart SHALL show a total equal to the sum of line totals
2. WHERE discounts are enabled THE cart SHALL apply at most one discount code
`;

describe('parseRequirements', () => {
  it('reads requirements, user stories and multi-line acceptance criteria', () => {
    const reqs = parseRequirements(REQUIREMENTS);
    expect(reqs.map(r => [r.id, r.title, r.criteria.length])).toEqual([['1', 'Add items', 3], ['2', 'Totals', 2]]);
    expect(reqs[0]!.userStory).toBe('As a shopper, I want to add items, so that I can buy them.');
    expect(reqs[0]!.criteria[1]!.text).toBe('IF the quantity is zero or negative THEN THE cart SHALL reject the item with a validation error');
    expect(reqs[0]!.criteria.map(c => c.kind)).toEqual(['event', 'unwanted', 'ubiquitous']);
    expect(reqs[1]!.criteria.map(c => c.kind)).toEqual(['state', 'optional']);
  });

  it('accepts EARS lists directly under a heading and ignores non-EARS bullets there', () => {
    const reqs = parseRequirements('## Login\n\n- WHEN the password is wrong THE system SHALL show an error\n- Some note\n');
    expect(reqs).toHaveLength(1);
    expect(reqs[0]!.criteria).toHaveLength(1);
  });
});

describe('properties (KR-77)', () => {
  it('classifies EARS patterns', () => {
    expect(classifyEars('WHEN x THE system SHALL y')).toBe('event');
    expect(classifyEars('WHEN x AND WHILE y THE system SHALL z')).toBe('complex');
    expect(classifyEars('the system does x')).toBe('other');
  });

  it('restates each criterion as a universally quantified property', () => {
    expect(criterionToProperty('WHEN the shopper adds an item THEN THE cart SHALL contain that item', 'event'))
      .toBe('For every valid input and state in which the shopper adds an item, the cart shall contain that item.');
    expect(criterionToProperty('IF the quantity is zero THEN THE cart SHALL reject the item', 'unwanted'))
      .toContain('For every input or state in which the quantity is zero, the cart shall reject the item');
    expect(criterionToProperty('WHILE the cart is not empty THE cart SHALL show a total', 'state'))
      .toBe('For every sequence of operations performed while the cart is not empty, the cart shall show a total after each operation.');
    const props = deriveProperties(parseRequirements(REQUIREMENTS));
    expect(props.map(p => p.id)).toEqual(['P1.1', 'P1.2', 'P1.3', 'P2.1', 'P2.2']);
  });
});

describe('detectPbtFramework', () => {
  it('picks fast-check for JS/TS with the right package manager, Hypothesis for Python, proptest for Rust', () => {
    const js = tmp();
    writeFileSync(join(js, 'package.json'), JSON.stringify({ devDependencies: { typescript: '5' } }));
    writeFileSync(join(js, 'bun.lock'), '');
    expect(detectPbtFramework(js)).toEqual({ language: 'TypeScript', library: 'fast-check', install: 'bun add -d fast-check', installed: false });
    const py = tmp();
    writeFileSync(join(py, 'pyproject.toml'), 'dependencies = ["hypothesis"]');
    expect(detectPbtFramework(py)).toMatchObject({ library: 'Hypothesis', installed: true });
    const rs = tmp();
    writeFileSync(join(rs, 'Cargo.toml'), '[package]');
    expect(detectPbtFramework(rs).library).toBe('proptest');
  });

  /** A folder with these files: their paths and texts. */
  function project(files: Record<string, string>): string {
    const root = tmp();
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(root, path, '..'), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    return root;
  }
  /** A .NET shop as dotnet/eShop is built: a `.slnx`, code in subfolders, and a package.json for its browser tests. */
  const SHOP = {
    'package.json': JSON.stringify({ devDependencies: { '@playwright/test': '1' } }),
    'e2e/Cart.spec.ts': '',
    'eShop.slnx': '<Solution/>',
    'global.json': JSON.stringify({ 'msbuild-sdks': { 'MSTest.Sdk': '4.0.2' } }),
    'src/Cards/Cards.csproj': '<Project Sdk="Microsoft.NET.Sdk"/>',
    'src/Cards/Card.cs': '',
    'src/Cards/Mask.cs': '',
    'src/Cards/obj/a.js': '',
    'src/Cards/obj/b.js': '',
    'src/Cards/obj/c.js': '',
  };

  it('takes the language most of the code is written in, not the package.json beside it', () => {
    expect(detectPbtFramework(project(SHOP))).toEqual({ language: 'C#', library: 'FsCheck', install: 'dotnet add package FsCheck', installed: false });
    expect(detectPbtFramework(project({ 'package.json': '{}', 'pom.xml': '<project/>', 'src/main/java/A.java': '' })).library).toBe('jqwik');
    expect(detectPbtFramework(project({ 'package.json': '{}', 'services/api/pyproject.toml': 'hypothesis = "6"', 'services/api/a.py': '' }))).toMatchObject({ library: 'Hypothesis', installed: true });
    expect(detectPbtFramework(project({ 'package.json': '{}', 'app/models/a.rb': '', 'app/models/b.rb': '', 'app/js/a.js': '' })).library).toContain('for the language');
  });

  it('takes the language of the files the spec names, also when most of the project is in another one', () => {
    const shop = project(SHOP);
    expect(detectPbtFramework(shop, 'The page asks `e2e/Cart.spec.ts` and [the helper](e2e/cart-helpers.ts).')).toMatchObject({ language: 'TypeScript', library: 'fast-check', install: 'npm install -D fast-check' });
    expect(detectPbtFramework(shop, 'The page is built with Next.js, not with Node.js alone.').library).toBe('FsCheck');
    expect(detectPbtFramework(tmp(), 'Create `src/Cards/Mask.cs`.').library).toBe('FsCheck');
  });

  it('names the package of FsCheck for the test framework, and says when it is there', () => {
    const of = (reference: string) => {
      const { install, installed } = detectPbtFramework(project({ 'A.sln': '', 'src/A.cs': '', 'tests/T.csproj': `<PackageReference Include="${reference}" />` }));
      return [install, installed];
    };
    expect(of('xunit')).toEqual(['dotnet add package FsCheck.Xunit', false]);
    expect(of('xunit.v3.mtp-v2')).toEqual(['dotnet add package FsCheck.Xunit.v3', false]);
    expect(of('NUnit')).toEqual(['dotnet add package FsCheck.NUnit', false]);
    expect(of('FsCheck.NUnit')).toEqual(['dotnet add package FsCheck', true]);
  });
});

describe('preparePropertyTests', () => {
  it('writes properties.md for the spec and returns the agent prompt', () => {
    const project = tmp();
    writeFileSync(join(project, 'package.json'), JSON.stringify({ devDependencies: { 'fast-check': '3' } }));
    const specDir = join(project, '.nexgile', 'specs', 'cart');
    mkdirSync(specDir, { recursive: true });
    writeFileSync(join(specDir, 'requirements.md'), REQUIREMENTS);
    const plan = preparePropertyTests(specDir, project, 'cart');
    const doc = readFileSync(join(specDir, 'properties.md'), 'utf-8');
    expect(doc).toContain('# Correctness properties: cart');
    expect(doc).toContain('### P1.2');
    expect(doc).toContain('- Test: _not written yet_');
    expect(plan.framework.installed).toBe(true);
    expect(plan.prompt).toContain('fast-check');
    // Paths in the prompt are relative to the project
    expect(plan.prompt).toContain('.nexgile/specs/cart/properties.md');
    expect(plan.prompt).not.toContain(project);
    expect(plan.prompt).not.toContain('not installed yet');
  });

  it('asks for the library of the code that the design and the tasks speak of', () => {
    const root = tmp();
    writeFileSync(join(root, 'package.json'), '{}');
    const specDir = join(root, '.nexgile', 'specs', 'mask');
    mkdirSync(specDir, { recursive: true });
    writeFileSync(join(specDir, 'requirements.md'), REQUIREMENTS);
    writeFileSync(join(specDir, 'tasks.md'), '- [ ] 1. Create `src/GiftCards.API/Security/GiftCardCodeMask.cs`');
    const { prompt } = preparePropertyTests(specDir, root, 'mask');
    expect(prompt).toContain('property-based test with FsCheck (C#)');
    expect(prompt).not.toContain('fast-check');
  });

  it('explains what is missing', () => {
    const project = tmp();
    const specDir = join(project, 'spec');
    mkdirSync(specDir);
    expect(() => preparePropertyTests(specDir, project, 's')).toThrow('no requirements.md');
    writeFileSync(join(specDir, 'requirements.md'), '# Nothing here');
    expect(() => preparePropertyTests(specDir, project, 's')).toThrow('No acceptance criteria');
  });
});

describe('parsePropertiesDoc', () => {
  it('reads back the properties as written, not yet tested', () => {
    const project = tmp();
    const specDir = join(project, '.nexgile', 'specs', 'cart');
    mkdirSync(specDir, { recursive: true });
    writeFileSync(join(specDir, 'requirements.md'), REQUIREMENTS);
    preparePropertyTests(specDir, project, 'cart');
    const entries = parsePropertiesDoc(readFileSync(join(specDir, 'properties.md'), 'utf-8'));
    expect(entries.map(e => e.id)).toEqual(['P1.1', 'P1.2', 'P1.3', 'P2.1', 'P2.2']);
    expect(entries.every(e => e.status === 'not_run' && e.test === null && e.detail === null)).toBe(true);
    expect(entries[0]!.criterion).toBe('WHEN the shopper adds an item THEN THE cart SHALL contain that item');
    expect(entries[0]!.statement).toStartWith('For every valid input and state in which the shopper adds an item');
  });

  it('reads the test and result the agent recorded', () => {
    const entries = parsePropertiesDoc([
      '# Correctness properties: cart',
      '',
      '## Requirement 1: Add items',
      '',
      '### P1.1',
      '',
      '- Criterion 1.1 (event-driven (WHEN)): WHEN x THE cart SHALL y',
      '- Property: For every x, y.',
      '- Test: `src/cart.property.test.ts` › "P1.1: adding contains"',
      '- Status: **passed** (100 runs)',
      '',
      '### P1.2',
      '',
      '- Property: For every quantity <= 0, rejected.',
      '- Test: src/cart.property.test.ts › "P1.2"',
      '- Status: failed — counterexample: quantity = 0',
      '',
      '### P1.3',
      '',
      '- Property: Never more than 99.',
      '- Test: _not written yet_',
      '- Status: not testable: needs the checkout service',
      '',
    ].join('\n'));
    expect(entries).toEqual([
      { id: 'P1.1', criterion: 'WHEN x THE cart SHALL y', statement: 'For every x, y.', test: '`src/cart.property.test.ts` › "P1.1: adding contains"', status: 'passed', detail: '100 runs' },
      { id: 'P1.2', criterion: '', statement: 'For every quantity <= 0, rejected.', test: 'src/cart.property.test.ts › "P1.2"', status: 'failed', detail: 'counterexample: quantity = 0' },
      { id: 'P1.3', criterion: '', statement: 'Never more than 99.', test: null, status: 'not_testable', detail: 'needs the checkout service' },
    ]);
  });

  it('is included in the spec detail once properties.md exists', () => {
    const project = tmp();
    const specDir = join(project, '.nexgile', 'specs', 'cart');
    mkdirSync(specDir, { recursive: true });
    writeFileSync(join(specDir, 'requirements.md'), REQUIREMENTS);
    expect(loadSpec(project, 'cart')!.propertyTests).toBeUndefined();
    preparePropertyTests(specDir, project, 'cart');
    expect(loadSpec(project, 'cart')!.propertyTests).toHaveLength(5);
  });
});

describe('a German or French document (LNG-3)', () => {
  const GERMAN = `---
language: de
---

# Anforderungsdokument: Warenkorb

## Einleitung

1. Kein Kriterium.

## Anforderungen

### Anforderung 1: Artikel hinzufügen

**User Story:** Als Kunde möchte ich Artikel hinzufügen, damit ich sie kaufen kann

#### Akzeptanzkriterien

1. WENN der Kunde einen Artikel hinzufügt, MUSS der Warenkorb diesen Artikel enthalten
2. FALLS der Artikel ausverkauft ist, DANN MUSS der Warenkorb den Artikel
   ablehnen

### Anforderung 2: Summe

**Akzeptanzkriterien:**

1. Der Warenkorb MUSS die Summe anzeigen
`;

  it('has a property for each criterion, in its own words', () => {
    const requirements = parseRequirements(GERMAN);
    expect(requirements.map((r) => [r.id, r.title, r.criteria.map((c) => c.kind)])).toEqual([
      ['1', 'Artikel hinzufügen', ['event', 'unwanted']],
      ['2', 'Summe', ['ubiquitous']],
    ]);
    expect(requirements[0]!.userStory).toBe('Als Kunde möchte ich Artikel hinzufügen, damit ich sie kaufen kann');
    const properties = deriveProperties(requirements);
    expect(properties.map((p) => p.id)).toEqual(['P1.1', 'P1.2', 'P2.1']);
    // never half English: the criterion is the property
    expect(properties[1]!.statement).toBe('For every valid input: FALLS der Artikel ausverkauft ist, DANN MUSS der Warenkorb den Artikel ablehnen.');
    expect(classifyEars('Der Warenkorb sollte schnell sein')).toBe('other');
  });

  it('a French one with stable IDs, and a bug report', () => {
    const french = "# Document d'exigences : Panier\n\n## Introduction\n\n## Exigences\n\n### Exigence 3 : Total\n\n#### Critères d'acceptation\n\n1. LÀ OÙ la remise est activée, le panier DOIT l'afficher\n";
    expect(parseRequirements(french).map((r) => [r.id, r.title, r.criteria.map((c) => c.kind)])).toEqual([['3', 'Total', ['optional']]]);
    const bug = '# Fehlerbericht: Summe\n\n## Aktuelles Verhalten\n\n1. Die Summe fehlt.\n\n## Erwartetes Verhalten\n\n1. WENN der Warenkorb geöffnet wird, MUSS die Summe erscheinen\n';
    expect(parseRequirements(bug).flatMap((r) => r.criteria.map((c) => c.kind))).toEqual(['event']);
  });
});

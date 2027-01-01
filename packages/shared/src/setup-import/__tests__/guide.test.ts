/** The guide says what the program reads: its two tables are made from `sources.ts` (`UPDATE_SETUP_GUIDE=1` writes them again). */
import { expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { IMPORT_TOOL_LABELS } from '../../slash-commands/editor-commands.ts';
import { MEMORY_SOURCES, PROJECT_SETTINGS, PROJECT_SOURCES, TOOL_DOCUMENTS, USER_SETTINGS, USER_SOURCES, type SourceTable } from '../sources.ts';
import { SETUP_FILE_BYTES, SETUP_HOME_BYTES, SETUP_HOME_FILES } from '../types.ts';
import { SETUPS } from './homes.ts';

const root = join(import.meta.dir, '../../../../..');
const file = join(root, 'docs/desktop/bring-your-setup.md');
const tools = Object.keys(TOOL_DOCUMENTS) as Array<keyof typeof TOOL_DOCUMENTS>;

const toolTable = (): string => [
  '| Tool | Version | Its documents |', '|---|---|---|',
  ...tools.map(tool => `| ${IMPORT_TOOL_LABELS[tool]} | ${TOOL_DOCUMENTS[tool].version} | ${TOOL_DOCUMENTS[tool].pages.map(page => `[${new URL(page).pathname.split('/').filter(Boolean).at(-1)}](${page})`).join(', ')} |`),
].join('\n');

const placesOf = (tool: string, table: SourceTable, settings: ReadonlyArray<{ tool: string; path: string }>): string[] =>
  [...new Set([...Object.values(table).flat(), ...settings].filter(source => source.tool === tool).map(source => `\`${source.path}\``))];
const fileTable = (): string => [
  '| Tool | In the repository | In the home folder |', '|---|---|---|',
  ...tools.map(tool => `| ${IMPORT_TOOL_LABELS[tool]} | ${placesOf(tool, PROJECT_SOURCES, PROJECT_SETTINGS).join(', ')} | ${placesOf(tool, USER_SOURCES, [...USER_SETTINGS, ...MEMORY_SOURCES]).join(', ')} |`),
].join('\n');

test('the tables of the guide are those of the program', () => {
  let guide = readFileSync(file, 'utf-8');
  for (const [name, table] of [['tools', toolTable()], ['files', fileTable()]] as const) {
    const [start, end] = [`<!-- ${name}:start -->`, `<!-- ${name}:end -->`];
    expect(guide).toContain(start);
    guide = `${guide.slice(0, guide.indexOf(start) + start.length)}\n${table}\n${guide.slice(guide.indexOf(end))}`;
  }
  if (process.env.UPDATE_SETUP_GUIDE) writeFileSync(file, guide);
  expect(readFileSync(file, 'utf-8')).toBe(guide);
});

test('every tool of the guide has a made-up home folder, and the limits are the ones of the program', () => {
  expect(Object.keys(SETUPS).sort()).toEqual([...tools].sort());
  for (const tool of tools) expect(Object.keys(SETUPS[tool].home).length).toBeGreaterThan(5);
  const guide = readFileSync(file, 'utf-8').replace(/\s+/g, ' ');
  expect(guide).toContain(`At most ${SETUP_HOME_FILES.toLocaleString('en-US')} files, ${SETUP_FILE_BYTES / 1024 / 1024} MB each and ${SETUP_HOME_BYTES / 1024 / 1024} MB together.`);
});

test('the person\'s guide names the same tools', () => {
  const guide = readFileSync(join(root, 'packages/agent-resources/resources/docs/bring-your-setup.md'), 'utf-8');
  for (const tool of tools) expect(guide).toContain(IMPORT_TOOL_LABELS[tool]);
});

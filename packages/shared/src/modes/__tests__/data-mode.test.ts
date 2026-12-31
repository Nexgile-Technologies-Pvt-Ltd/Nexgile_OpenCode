/** The mode Data (WIS-5): there only while a database can be asked, reads only, and an organisation's own mode "data" of before stays what it is. */
import { afterEach, describe, expect, it } from 'bun:test';
import { setDatabasesHost } from '../../databases/offered.ts';
import { DATABASE_TOOLS } from '../../databases/index.ts';
import { DATA_MODE_SLUG, getAllModes, getModeBySlug, isToolOfferedInMode, listedModes, modesWith, type ModeConfig } from '../index.ts';
import { evaluateModeToolUse } from '../policy.ts';
import { modesListFor } from '../session-prompt.ts';

const slugs = (modes: readonly ModeConfig[]) => modes.map(({ slug }) => slug);
const data = getModeBySlug(DATA_MODE_SLUG)!;

afterEach(() => setDatabasesHost(null));

describe('the mode Data', () => {
  it('is offered with a database only: in the picker, in the / menu and in what an agent is told', () => {
    expect(slugs(listedModes(getAllModes()))).not.toContain(DATA_MODE_SLUG);
    expect(slugs(listedModes(getAllModes(), { databases: true }))).toContain(DATA_MODE_SLUG);
    expect(slugs(modesWith(getAllModes()))).toHaveLength(getAllModes().length - 1);
    for (const mode of ['code', 'coordinator']) {
      expect(modesListFor(getModeBySlug(mode)!, [])).not.toContain(DATA_MODE_SLUG);
      setDatabasesHost(() => true);
      expect(modesListFor(getModeBySlug(mode)!, [])).toContain(DATA_MODE_SLUG);
      setDatabasesHost(() => false);
      expect(modesListFor(getModeBySlug(mode)!, [])).not.toContain(DATA_MODE_SLUG);
      setDatabasesHost(null);
    }
  });

  it('has the tools for databases, and none that changes a file or runs a command', () => {
    for (const tool of DATABASE_TOOLS) expect([tool, isToolOfferedInMode(data, `mcp__session__${tool}`)]).toEqual([tool, true]);
    for (const [tool, input] of [['Write', { file_path: '/w/a.ts', content: 'x' }], ['Edit', { file_path: '/w/a.sql', old_string: 'a', new_string: 'b' }], ['Bash', { command: 'psql -c "select 1"' }]] as const) expect([tool, evaluateModeToolUse(data, tool, input, { workingDirectory: '/w' }).type]).toEqual([tool, 'block']);
    expect(isToolOfferedInMode(data, 'mcp__session__create_artifact')).toBe(true);
    expect(isToolOfferedInMode(data, 'mcp__session__ask_followup_question')).toBe(true);
  });

  it('says to read the notes, to ask back once, to count twice and to say when the data does not have it', () => {
    for (const words of ['database_notes', 'Ask back once', 'second time', 'does_not_say', 'contradict each other', 'time zone', 'currenc', 'deleted', 'database_answer', 'database_propose_note', 'only read']) expect(data.customInstructions).toContain(words);
  });

  it('leaves a mode "data" that somebody made as it is, and a changed built-in one stays behind its condition', () => {
    const own: ModeConfig = { slug: 'data', name: 'Our data', roleDefinition: 'r', groups: ['read'] };
    expect(slugs(listedModes(getAllModes([own])))).toContain('data');
    const changed: ModeConfig = { ...data, name: 'Numbers', onlyWith: undefined, source: 'project' };
    expect(slugs(listedModes(getAllModes([changed])))).not.toContain(DATA_MODE_SLUG);
    expect(listedModes(getAllModes([changed]), { databases: true }).find(({ slug }) => slug === DATA_MODE_SLUG)?.name).toBe('Numbers');
  });
});

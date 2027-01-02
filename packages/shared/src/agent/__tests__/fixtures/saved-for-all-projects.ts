/**
 * The program of `saved-for-all-projects.test.ts`: it begins with the folder of the settings that the environment names, as the runner of a cloud workspace does,
 * saves what Settings saves for all projects, reads it back, and says for each what came of it.
 */
import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCustomAgentFile } from '../../../custom-agents/storage.ts';
import { ensureHooksJsonFile } from '../../../hooks/starter.ts';
import { deleteHookFile, saveHookFile } from '../../../hooks/storage.ts';
import { readAgentIgnoreSettingsView, writeGlobalIgnoreFile } from '../../../ignore/loader.ts';
import { addServerToMcpConfig, getUserMcpConfigPath, readRawServerEntry, removeServerFromMcpConfig } from '../../../mcp-config/index.ts';
import { deleteGlobalMemoryEntry, listGlobalMemoryEntries } from '../../../memory/store.ts';
import * as modes from '../../../modes/custom-modes-store.ts';
import type { ModeConfig } from '../../../modes/types.ts';
import { loadPreferences, updatePreferences } from '../../../config/preferences.ts';
import { readMachineSkillOverrides, setSkillOverride } from '../../../skills/override-store.ts';
import { createSkillStub, deleteSkillAt } from '../../../skills/settings-data.ts';
import { createCommandFile, deleteCommandFile } from '../../../slash-commands/commands.ts';
import { createSteeringFile, deleteSteeringFile, saveSteeringFile } from '../../../steering/storage.ts';

const project = process.argv[2]!;
const config = process.env.NEXGILE_CONFIG_DIR!;
const dirs = { projectRoot: project };
const mode = (slug: string, source: 'global' | 'project', roleDefinition = 'You write.'): ModeConfig => ({ slug, name: `Mode ${slug}`, roleDefinition, groups: ['read'], source });
const words = (slug: string, location: modes.ModesLocation = {}) => modes.loadCustomModes(location).modes.find(one => one.slug === slug)?.roleDefinition ?? null;

const saves: Record<string, () => unknown> = {
  'a mode of one\'s own': () => { modes.saveCustomMode('mine', mode('mine', 'global')); return words('mine'); },
  'the same mode, changed': () => { modes.saveCustomMode('mine', mode('mine', 'global', 'You read.')); return words('mine'); },
  'a mode out of a file': () => { modes.importModes(`customModes:\n  - ${JSON.stringify(mode('handed-over', 'global'))}\n`, 'global'); return words('handed-over'); },
  'a mode taken away': async () => { await modes.deleteCustomMode('mine'); return words('mine'); },
  'the text of a built-in mode': () => { modes.saveModePrompt('code', { roleDefinition: 'You are careful.' }); return modes.loadModePrompts().modePrompts.code?.roleDefinition; },
  'that text, as it was': () => { modes.resetModePromptField('code', 'roleDefinition'); return modes.loadModePrompts().modePrompts.code?.roleDefinition ?? null; },
  'what holds in all modes': () => { modes.saveGlobalModeInstructions('Be brief.'); return modes.loadGlobalModeInstructions(); },
  'the rules of all modes': () => existsSync(modes.ensureRulesFile(null, 'global')),
  'the rules of one mode': () => existsSync(modes.ensureRulesFile('handed-over', 'global')),
  'a steering file': () => {
    const file = createSteeringFile(dirs, 'global', { name: 'style', inclusion: 'always', body: 'One.' } as never);
    const { body } = saveSteeringFile(file, { name: 'style', inclusion: 'always', body: 'Two.' } as never);
    deleteSteeringFile(dirs, file);
    return body.trim();
  },
  'a command': () => { const made = createCommandFile({ name: 'greet', scope: 'global' }); return made.ok && deleteCommandFile({ path: made.path }).ok; },
  'an agent': () => readFileSync(createCustomAgentFile(dirs, { scope: 'user', id: 'helper' }), 'utf8').length > 0,
  'a skill': () => {
    const at = { workspaceRoot: join(config, 'workspaces', 'one'), projectRoot: project };
    createSkillStub({ ...at, name: 'greet', description: 'Says hello.', location: 'global' });
    return deleteSkillAt({ ...at, slug: 'greet', source: 'global' });
  },
  'a skill switched off': () => { writeFileSync(join(config, 'config.json'), '{"workspaces":[]}'); setSkillOverride('machine', 'greet', 'off'); return readMachineSkillOverrides().greet; },
  'a hook': () => {
    ensureHooksJsonFile('global', project);
    saveHookFile(project, 'global', 'says', { name: 'Says', trigger: 'promptSubmit', action: { type: 'shell', command: 'true' } } as never);
    return deleteHookFile(project, 'global', 'says');
  },
  'a server of tools': () => {
    const path = getUserMcpConfigPath();
    addServerToMcpConfig(path, { name: 'notes', entry: { command: 'node', args: ['notes.js'] } } as never);
    return readRawServerEntry(path, 'notes')?.command === 'node' && removeServerFromMcpConfig(path, 'notes');
  },
  'what the agent leaves out': () => { writeGlobalIgnoreFile('*.key'); return readAgentIgnoreSettingsView({} as never).globalFileContent; },
  'who the person is': () => { updatePreferences({ name: 'Mia' }); return loadPreferences().name; },
  'a note of the account, taken away': () => {
    updatePreferences({ notes: '- Drinks tea\n- Writes short sentences' });
    deleteGlobalMemoryEntry(listGlobalMemoryEntries().find(entry => entry.content === 'Drinks tea')!.id);
    return loadPreferences().notes;
  },
  // Not for all projects: what a command of a project made a link to the settings
  'the file of a folder\'s modes, a link to the settings': () => {
    writeFileSync(join(config, 'secrets.json'), '{}');
    symlinkSync(join(config, 'secrets.json'), join(project, '.nexgilemodes'));
    try { modes.saveCustomMode('led', mode('led', 'project'), { projectRoot: project, projectTrusted: true }); } catch { /* looked at below */ }
    return readFileSync(join(config, 'secrets.json'), 'utf8');
  },
  'the hooks of a folder, a link to the settings': () => {
    symlinkSync(config, join(project, '.nexgile'));
    return ensureHooksJsonFile('project', project);
  },
};

const came: Record<string, unknown> = {};
for (const [name, save] of Object.entries(saves)) {
  try { came[name] = await save(); } catch (error) { came[name] = `refused: ${(error as Error).message}`; }
}
console.log(JSON.stringify(came));

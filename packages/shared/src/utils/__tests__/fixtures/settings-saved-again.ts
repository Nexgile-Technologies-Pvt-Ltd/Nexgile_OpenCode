/**
 * The program of `settings-on-a-full-disk.test.ts`: changes one of each kind of setting, with a word in it. The first run makes them, the second has no room for
 * anything and says for each what the app was told.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { saveWorkspacePermissions } from '../../../agent/permissions-config.ts';
import { AutomationSystem } from '../../../automations/automation-system.ts';
import { loadPreferences, savePreferences } from '../../../config/preferences.ts';
import { loadStoredConfig, saveConfig } from '../../../config/storage.ts';
import { setSessionDraft } from '../../../config/storage/drafts.ts';
import { saveAppTheme } from '../../../config/storage/themes.ts';
import { saveWorkspacePlan } from '../../../config/storage/workspace-data.ts';
import { addTrustedFolder } from '../../../config/trusted-folders.ts';
import { updateEditorSetting } from '../../../editor-settings/storage.ts';
import { saveHookFile } from '../../../hooks/storage.ts';
import { writeGlobalIgnoreFile } from '../../../ignore/loader.ts';
import { importKeybindings } from '../../../keybindings/storage.ts';
import { getDefaultLabelConfig, saveLabelConfig } from '../../../labels/storage.ts';
import { addServerToMcpConfig, getUserMcpConfigPath } from '../../../mcp-config/index.ts';
import * as modes from '../../../modes/custom-modes-store.ts';
import { setSkillOverride } from '../../../skills/override-store.ts';
import { getDefaultStatusConfig, saveStatusConfig } from '../../../statuses/storage.ts';
import { createSteeringFile, listSteeringFiles, saveSteeringFile } from '../../../steering/storage.ts';
import { saveViewsConfig } from '../../../views/storage.ts';

const [project, word] = process.argv.slice(2) as [string, string];
const config = process.env.NEXGILE_CONFIG_DIR!;
const workspace = join(config, 'workspaces', 'one');
const isFirst = loadStoredConfig() === null;
mkdirSync(workspace, { recursive: true });

const saves: Record<string, () => unknown> = {
  'the settings of the app': () => saveConfig({ workspaces: [{ id: 'one', name: word, rootPath: workspace, createdAt: 1 }], activeWorkspaceId: 'one', activeSessionId: null, llmConnections: [] } as never),
  'who the person is': () => savePreferences({ ...loadPreferences(), name: word }),
  'what stands in a chat\'s field': () => setSessionDraft('chat', { text: word } as never),
  'the colours': () => saveAppTheme({ accent: word } as never),
  'a plan': () => saveWorkspacePlan('one', { title: word } as never),
  'the folders that are trusted': () => { const folder = join(project, word); if (isFirst) mkdirSync(folder); addTrustedFolder(isFirst ? folder : project); },
  'the editor': () => updateEditorSetting('editor.fontFamily', word),
  'the keys': () => importKeybindings([], [{ key: 'ctrl+shift+y', command: 'workbench.action.files.save', when: word }]),
  'a hook': () => saveHookFile(project, 'global', 'says', { name: word, trigger: 'promptSubmit', action: { type: 'shell', command: 'true' } } as never),
  'what the agent leaves out': () => writeGlobalIgnoreFile(`${word}.key`),
  'the labels': () => saveLabelConfig(workspace, { ...getDefaultLabelConfig(), labels: [{ id: 'one', name: word }] } as never),
  'the states': () => saveStatusConfig(workspace, { ...getDefaultStatusConfig(), note: word } as never),
  'the views': () => saveViewsConfig(workspace, { version: 1, views: [{ id: 'one', name: word }] } as never),
  'what an agent may do': () => saveWorkspacePermissions(workspace, { allowedBashPatterns: [word] } as never),
  'a server of tools': () => addServerToMcpConfig(getUserMcpConfigPath(), { name: word, entry: { command: 'node' } } as never),
  'a mode': () => modes.saveCustomMode('mine', { slug: 'mine', name: 'Mine', roleDefinition: word, groups: ['read'], source: 'global' }),
  'what holds in all modes': () => modes.saveGlobalModeInstructions(word),
  'a skill switched off': () => setSkillOverride('machine', word, 'off'),
  'a steering file': () => {
    const text = { name: 'style', inclusion: 'always', body: word } as never;
    const file = isFirst ? createSteeringFile({ projectRoot: project }, 'global', text) : listSteeringFiles({ projectRoot: project }).files.find(one => one.name === 'style');
    saveSteeringFile(file as never, text);
  },
};
if (isFirst) {
  // A scheduled task that somebody wrote by hand has no id: the app gives it one
  const { writeFileSync } = await import('node:fs');
  writeFileSync(join(workspace, 'automations.json'), JSON.stringify({ version: 2, automations: { SchedulerTick: [{ name: word, cron: '0 9 * * *', actions: [{ type: 'prompt', prompt: 'Look.' }] }] } }));
} else saves['the scheduled tasks'] = () => void new AutomationSystem({ workspaceRootPath: workspace, workspaceId: 'one' } as never);

const came: Record<string, unknown> = {};
for (const [name, save] of Object.entries(saves)) {
  try {
    await save();
    came[name] = 'saved';
  } catch (error) {
    came[name] = (error as NodeJS.ErrnoException).code ?? (error as Error).message;
  }
}
console.log(JSON.stringify(came));
process.exit(0);

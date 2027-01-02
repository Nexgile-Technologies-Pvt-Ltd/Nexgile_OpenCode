/** What an engine wrote of the output of commands, as it was printed (sandbox/engine-output.ts says where and why). Only in the cloud. */
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { engineTempRoot } from '../../sandbox/engine-output.ts';
import { isSandboxForced } from '../../sandbox/settings.ts';
import { realPlace } from '../../utils/file-place.ts';
import { expandHome } from './cloud-path-guard.ts';

const PATH_FIELDS = ['file_path', 'notebook_path', 'path'] as const;

/** Whether this call of a file tool is for something that the engine wrote. */
export function isEngineOutput(input: Readonly<Record<string, unknown>> | undefined, cwd: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!input || !isSandboxForced(env)) return false;
  const home = env.HOME || homedir();
  const places = [engineTempRoot(), join(home, '.claude', 'projects')].flatMap(place => [place, realPlace(place)]);
  return PATH_FIELDS.some((field) => {
    const given = input[field];
    if (typeof given !== 'string' || !given.trim()) return false;
    const path = resolve(cwd, expandHome(given.trim(), home));
    return [path, realPlace(path)].some(one => places.some(place => one === place || one.startsWith(place + sep)));
  });
}

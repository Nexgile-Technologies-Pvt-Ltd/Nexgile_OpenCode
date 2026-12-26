import { delimiter, dirname } from 'node:path';

/**
 * Puts the folder of the app's own ripgrep at the end of PATH, for Pi's grep tool: it takes `rg` from PATH and would
 * otherwise download it from GitHub, which a closed network refuses. A ripgrep of the machine still comes first.
 */
export function offerRipgrep(ripgrepPath: string | undefined, env: NodeJS.ProcessEnv = process.env): void {
  if (!ripgrepPath) return;
  const folder = dirname(ripgrepPath);
  const folders = (env.PATH ?? '').split(delimiter).filter(Boolean);
  if (!folders.includes(folder)) env.PATH = [...folders, folder].join(delimiter);
}

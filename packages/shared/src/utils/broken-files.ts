/** What the app does with a file of its own that it cannot read (#2305): the file is never written over before it stands beside itself under another name. */
import { existsSync } from './guarded-fs.ts';

/** The name under which a file that cannot be read is kept: beside itself, with the time, and never the name of another one. */
export function brokenName(file: string, now = new Date()): string {
  const name = `${file}.broken-${now.toISOString().slice(0, 19).replaceAll(':', '-')}`;
  for (let n = 1; ; n++) {
    const free = n === 1 ? name : `${name}-${n}`;
    if (!existsSync(free)) return free;
  }
}

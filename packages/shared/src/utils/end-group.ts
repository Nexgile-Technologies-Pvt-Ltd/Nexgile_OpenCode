import { spawn } from 'node:child_process';
import { win32 } from 'node:path';

/**
 * Ends a program that was started with `detached: true`, with all that it started: on Linux and macOS they are a group. Windows has none, and ending a program
 * there leaves those below it, which go on and keep its output open; its own `taskkill` takes them all, and at once whatever the signal. So it has to be asked
 * while the program still runs.
 */
export function endGroup(pid: number | undefined, signal: 'SIGTERM' | 'SIGKILL' = 'SIGKILL'): void {
  if (!pid) return;
  if (process.platform === 'win32') {
    spawn(win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'), ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).once('error', () => {});
    return;
  }
  try {
    process.kill(-pid, signal);
  } catch {
    // it ended by itself in this moment
  }
}

/**
 * A stand-in rtk for tests: `rtk rewrite "<cmd>"` prints `rtk <cmd>` and exits 0 (a rewrite);
 * any other first argument exits 1.
 *
 * macOS and Linux: a `#!/bin/sh` script in `dir`. Windows runs no `#!` script and no `.cmd`
 * without a shell (spawnSync fails with EINVAL), and rtk itself is an `.exe` there, so the same
 * logic is compiled into one with Bun, as apps/electron/e2e/support/fake-command.ts does. It is kept
 * in the temp folder by its content (built once) and started once here, since the first start of a
 * new .exe (scanned by the virus checker) can take seconds. Even warm it takes 30-200 ms under load,
 * so callers that spawn it give rtk a larger budget.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = `if (process.argv[2] !== 'rewrite') process.exit(1);\nconsole.log('rtk ' + process.argv[3]);\n`;

/** Time to allow for `createFakeRtk` (the first Windows build takes a few seconds). */
export const FAKE_RTK_SETUP_MS = 60_000;

/** The path of a fake rtk; on macOS and Linux it is written to `dir`. */
export function createFakeRtk(dir: string): string {
  if (process.platform !== 'win32') {
    const path = join(dir, 'rtk');
    writeFileSync(path, '#!/bin/sh\n[ "$1" = rewrite ] || exit 1\necho "rtk $2"\nexit 0\n');
    chmodSync(path, 0o755);
    return path;
  }
  const hash = createHash('sha256').update(SCRIPT).digest('hex').slice(0, 16);
  const folder = join(tmpdir(), 'nexgile-test-fake-rtk');
  const exe = join(folder, `rtk-${hash}.exe`);
  if (!existsSync(exe)) {
    mkdirSync(folder, { recursive: true });
    const script = join(folder, `rtk-${hash}-${process.pid}.js`);
    const building = join(folder, `rtk-${hash}-${process.pid}.exe`);
    writeFileSync(script, SCRIPT);
    try {
      execFileSync(process.execPath, ['build', '--compile', script, '--outfile', building], { stdio: 'pipe' });
      try {
        renameSync(building, exe);
      } catch (error) {
        // Another test run built it meanwhile
        if (!existsSync(exe)) throw error;
      }
    } finally {
      rmSync(script, { force: true });
      rmSync(building, { force: true });
    }
  }
  spawnSync(exe, ['rewrite', 'warm up'], { timeout: 30_000 });
  return exe;
}

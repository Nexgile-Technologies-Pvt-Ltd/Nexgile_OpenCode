import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const repoRoot = join(import.meta.dir, '..', '..', '..', '..');

function readRepoFile(relativePath: string): string {
  return readFileSync(join(repoRoot, relativePath), 'utf-8');
}

describe('interceptor packaging contract', () => {
  it('includes interceptor-request-utils.ts in all packaging manifests/scripts', () => {
    const builderYml = readRepoFile('apps/electron/electron-builder.yml');
    // Every platform build (scripts/build.ts, also behind build-dmg.sh, build-linux.sh
    // and build-win.ps1) stages the interceptor through copyInterceptor().
    const buildCommon = readRepoFile('scripts/build/common.ts');
    const buildEntry = readRepoFile('scripts/build.ts');

    expect(builderYml).toContain('packages/shared/src/interceptor-request-utils.ts');
    expect(buildCommon).toContain("'interceptor-request-utils.ts'");
    expect(buildEntry).toContain('copyInterceptor(config)');
    for (const wrapper of ['build-dmg.sh', 'build-linux.sh', 'build-win.ps1']) {
      expect(readRepoFile(`apps/electron/scripts/${wrapper}`)).toContain('scripts/build.ts');
    }
  });
});

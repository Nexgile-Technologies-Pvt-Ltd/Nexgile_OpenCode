/**
 * An artifact that a thread wrote on its own machine, put into the workspace's store (MCH-2). The store is one for each machine, so both may
 * have gone on from the same version: then the thread's versions are the next ones here, and none of either is lost.
 */
import * as fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ArtifactConfig, ArtifactVersion } from '@nexgile/core/types';
import { ARTIFACT_CONFIG_FILENAME, ARTIFACT_VERSION_META_FILENAME, ARTIFACT_VERSIONS_DIRECTORY, artifactPaths, readArtifactConfig, serializeArtifactWrite, versionFolderName, writeFileAtomic } from './store.ts';

/** `from`: the artifact's folder as it came, whole or only the files that changed. It is emptied. */
export async function adoptArtifact(workspaceRootPath: string, id: string, from: string): Promise<ArtifactConfig> {
  const { folder } = artifactPaths(workspaceRootPath, id);
  return serializeArtifactWrite(folder, async () => {
    if (!existsSync(join(folder, ARTIFACT_CONFIG_FILENAME))) {
      await fs.rm(folder, { recursive: true, force: true });
      await fs.mkdir(dirname(folder), { recursive: true });
      await fs.rename(from, folder);
      return readArtifactConfig(workspaceRootPath, id);
    }
    const mine = await readArtifactConfig(workspaceRootPath, id);
    const theirs = JSON.parse(await fs.readFile(join(from, ARTIFACT_CONFIG_FILENAME), 'utf8')) as ArtifactConfig;
    const arrived = join(from, ARTIFACT_VERSIONS_DIRECTORY);
    const numbers = (await fs.readdir(arrived).catch(() => [] as string[])).filter((name) => /^\d{4,}$/.test(name)).map(Number).sort((a, b) => a - b);
    let last = mine.currentVersion;
    let isRenumbered = false;
    const { version: at } = artifactPaths(workspaceRootPath, id);
    const here: ArtifactVersion[] = [];
    for (let n = 1; n <= last; n++) here.push(...[await readVersion(at(n).dir)].flatMap((version) => version ?? []));
    for (const n of numbers) {
      const source = join(arrived, versionFolderName(n));
      const version = await readVersion(source);
      if (!version) continue;
      // The same version, under the number that it has here: its check or its reference may have changed, or its turn wrote it once more
      const same = here.find((v) => isSame(v, version)) ?? here.find((v) => v.n === n && v.digest === version.digest);
      const to = same?.n ?? (n > last ? n : last + 1);
      if (to !== n) {
        isRenumbered = true;
        await writeFileAtomic(join(source, ARTIFACT_VERSION_META_FILENAME), JSON.stringify({ ...version, n: to }, null, 2));
      }
      if (same) {
        await copyFiles(source, at(to).dir);
        continue;
      }
      await fs.mkdir(dirname(at(to).dir), { recursive: true });
      await fs.rename(source, at(to).dir);
      here.push({ ...version, n: to });
      last = to;
    }
    await fs.rm(arrived, { recursive: true, force: true });
    const isAhead = isRenumbered || mine.currentVersion > theirs.currentVersion;
    if (isAhead) await fs.rm(join(from, ARTIFACT_CONFIG_FILENAME), { force: true });
    await copyFiles(from, folder);
    const next: ArtifactConfig = { ...(isAhead ? mine : theirs), currentVersion: last, updatedAt: [mine.updatedAt, theirs.updatedAt].sort().at(-1)! };
    await writeFileAtomic(join(folder, ARTIFACT_CONFIG_FILENAME), JSON.stringify(next, null, 2));
    return next;
  });
}

/** Whether both are one version: what was written at one time, also when the same message wrote into it again (`UpdateArtifactInput.fold`). */
const isSame = (a: ArtifactVersion, b: ArtifactVersion): boolean =>
  a.createdAt === b.createdAt && a.author === b.author && (a.digest === b.digest || (!!a.turnId && a.turnId === b.turnId && a.sessionId === b.sessionId));

async function readVersion(dir: string): Promise<ArtifactVersion | null> {
  try {
    return JSON.parse(await fs.readFile(join(dir, ARTIFACT_VERSION_META_FILENAME), 'utf8')) as ArtifactVersion;
  } catch {
    return null;
  }
}

/** The files of `from` into `to`, each over the one that is there. */
async function copyFiles(from: string, to: string): Promise<void> {
  for (const entry of await fs.readdir(from, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const source = join(entry.parentPath, entry.name);
    const target = join(to, source.slice(from.length + 1));
    await fs.mkdir(dirname(target), { recursive: true });
    await fs.rename(source, target);
  }
}

import * as path from 'path';

import { realpathNative } from './real-path.ts';
import { isSensitivePath, SENSITIVE_DIRECTORIES } from './sensitive-paths.ts';
import { stripFileStream } from './strip-file-stream.ts';
import { match } from './wildcard.ts';

/**
 * Files that may hold secrets, for the reads the agent asks to make.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * ONE RULE FOR WHAT MAY HOLD SECRETS: `isSensitivePath`.
 *
 * Its name (`.env`, `.env.*`, `*.env`, a key or certificate, `credentials.*`,
 * `token.*`, a database…) or a folder on its path (`.ssh`, `secrets`,
 * `private`, `keys`, `certs`…) marks a file. It is the list inline completion,
 * the rules' file references, Send Problems, Auto-fix and `@problems` apply
 * (`maySendProblemsOf`), so a file one of them keeps from the model is the
 * file the others keep from it too (final regression QA, decision 3).
 *
 * Read auto-approve (`alwaysAllowReadOnly`, and every switch that promotes it:
 * a sub-task's inherited autonomy, the CLI's default run) does not cover such
 * a read: it asks a person (`checkAutoApproval`). A per-file grant that names
 * the file, or a permission rule that allows it, still approves it: the person
 * said so. And `nxgraph_explore`, which cannot ask about a file, leaves such a
 * file's source out unless the same grant names it (`createReadAccess`).
 *
 * Judged on the path from the workspace AND on the path the link leads to, so
 * a symbolic link named `notes.txt` that points at `.env` is the `.env` it
 * reads. A file outside the workspace is judged by its name and every folder
 * between it and the workspace (`../../.ssh/id_rsa`).
 * ─────────────────────────────────────────────────────────────────────────────
 */

export interface SensitiveFileOptions {
  /** Whose path rules apply. Defaults to the running platform. */
  platform?: NodeJS.Platform;
  /** Resolves symbolic links; `undefined` for a path that does not exist. Defaults to the file system. */
  realpath?: (file: string) => string | undefined;
  /**
   * Paths (relative, forward slashes) not to count, though the list names them:
   * `isSecretsExempt` for a reader that follows the `read` rules. Applied to
   * the path as named and to where a link leads, each on its own.
   */
  exempt?: (relativePosixPath: string) => boolean;
}

/**
 * The files the `read` rules never treat as holding secrets, though the list
 * names them: `.env.example`, checked into repositories with placeholders.
 * One test for `hardenRead` and the readers that cannot ask (fast context,
 * Cortex, codemaps, `search_files`, `lsp_symbol`, `codebase_search`), so the
 * two give one answer (round 9 re-review). `read_file` under Read auto-approve
 * does not use it: there the full list stands (decision 3).
 *
 * Judged on the file's own name, and never under a folder the rules treat as
 * secret: `secrets/prod.env.example` and `.ssh/id.env.example` are that
 * folder's (R2-NIT-1; the matcher's `*` crosses `/`, so the whole path is not
 * matched).
 */
export function isSecretsExempt(relativePosixPath: string): boolean {
  const segments = relativePosixPath.split('/').filter((segment) => segment.length > 0);
  const name = segments.pop();

  return (
    name !== undefined &&
    match(name, '*.env.example') &&
    !segments.some((segment) => SENSITIVE_DIRECTORIES.includes(segment.toLowerCase()))
  );
}

// The file system's answer (`realpathNative`). The source answered with the
// place a read tool pinned as it showed its card, while that card was decided,
// so the card and the read named the same file; nothing pins a place here, and
// a caller that does passes its own `realpath`.
const realpathOf = (file: string): string | undefined => realpathNative(file);

/** `file` from `root`, with forward slashes; the folders above it as `..`. */
function relativeFrom(root: string, file: string, flavour: typeof path.posix): string {
  return flavour.relative(root, file).split(flavour.sep).join('/');
}

/**
 * Whether reading `filePath` (relative to `cwd`, or absolute) would hand the
 * model a file that may hold secrets. Never throws.
 */
export function isSensitiveFile(
  filePath: string,
  cwd: string | undefined,
  options: SensitiveFileOptions = {},
): boolean {
  try {
    const platform = options.platform ?? process.platform;
    const flavour = platform === 'win32' ? path.win32 : path.posix;
    const realpath = options.realpath ?? realpathOf;
    const counts = (relativePosixPath: string) =>
      isSensitivePath(relativePosixPath) && !(options.exempt?.(relativePosixPath) ?? false);
    // `.env::$DATA` is `.env` on NTFS.
    const spelt = platform === 'win32' ? stripFileStream(filePath) : filePath;

    if (spelt.trim() === '') {
      return false;
    }

    if (!cwd) {
      return counts(spelt.split(flavour.sep).join('/'));
    }

    return readingsOf(spelt, cwd, { platform, realpath }).some((reading) => reading !== '' && counts(reading));
  } catch {
    // A path that cannot be judged is treated as one that may hold secrets:
    // the cost is one prompt.
    return true;
  }
}

/**
 * The readings a check by NAME judges `filePath` (relative to `cwd`, or
 * absolute) by: the path as named and, when a symbolic link takes it
 * elsewhere, where it leads. Each relative to the workspace (the real one for
 * where it leads) with forward slashes, `..` above it. Followed with
 * `fs.realpathSync.native`, which also expands an 8.3 short name. One answer to
 * "what does this path read" for `isSensitiveFile`, the per-file grants and
 * the readers that cannot ask (round 9, B3 x B4). Throws only if `realpath` does.
 */
export function readingsOf(
  filePath: string,
  cwd: string,
  options: Pick<SensitiveFileOptions, 'platform' | 'realpath'> = {},
): string[] {
  const platform = options.platform ?? process.platform;
  const flavour = platform === 'win32' ? path.win32 : path.posix;
  const realpath = options.realpath ?? realpathOf;
  const spelt = platform === 'win32' ? stripFileStream(filePath) : filePath;
  const root = flavour.resolve(cwd);
  const absolute = flavour.resolve(root, spelt);
  const named = relativeFrom(root, absolute, flavour);
  const real = realpath(absolute);

  if (real === undefined || real === absolute) {
    return [named];
  }

  const followed = relativeFrom(realpath(root) ?? root, platform === 'win32' ? stripFileStream(real) : real, flavour);

  return followed === named ? [named] : [named, followed];
}

/**
 * Whether a pattern NAMES `filePath`, a file that may hold secrets, rather than
 * merely covering it — what a per-file grant (`allowedReadFiles` /
 * `allowedWriteFiles`) and a `read` permission rule must do to read such a
 * file with nobody asked (round 9 review, MINOR-2; `hardenRead`'s dotenv guard
 * asks the same of a rule about a dotenv file).
 *
 * `covers` says whether the pattern matches a path, written the way `filePath`
 * is written. The pattern names the file when it covers it and none of the
 * ordinary files that could sit beside it, in a folder beside it, or in any
 * folder above it: `*`, `**`, `*.ts` in every folder and a write-list `src/**`
 * each cover such a file and are broad, while `.env`, `.env*`, `*.key`, `certs/**`
 * and `src/private/**` single it out. A probe that would itself be a file that
 * may hold secrets (`isSensitive`) proves nothing and is not tried: a pattern
 * that covers every file in `private/` names `private/`.
 *
 * Pure: the probes are names, never looked up.
 */
export function namesSensitiveFile(
  filePath: string,
  covers: (candidate: string) => boolean,
  isSensitive: (candidate: string) => boolean,
  flavour: typeof path.posix = path.posix,
): boolean {
  if (!covers(filePath)) {
    return false;
  }

  return ordinaryFilesAround(filePath, isSensitive, flavour).every((probe) => !covers(probe));
}

const PROBE = 'nexgile-probe';

/** Ordinary names beside `filePath`, in a folder beside it, and in every folder above it, up to the root. */
function ordinaryFilesAround(
  filePath: string,
  isSensitive: (candidate: string) => boolean,
  flavour: typeof path.posix,
): string[] {
  const extension = flavour.extname(filePath);
  const leaves = [`${PROBE}.txt`, `.${PROBE}`, ...(extension && extension !== '.txt' ? [`${PROBE}${extension}`] : [])];
  const names = [...leaves, ...leaves.map((leaf) => flavour.join(PROBE, leaf))];
  const probes: string[] = [];
  let folder = flavour.dirname(filePath);

  // Bounded all the same: a root is its own parent, but nothing else need be.
  for (let depth = 0; depth < 256; depth++) {
    for (const name of names) {
      const probe = folder === '.' ? name : flavour.join(folder, name);

      if (!isSensitive(probe)) {
        probes.push(probe);
      }
    }

    const parent = flavour.dirname(folder);

    if (parent === folder) {
      break;
    }

    folder = parent;
  }

  return probes;
}

/** `readsSensitiveFile`'s options: those of `isSensitiveFile`, and the files a read does not list. */
export interface ReadsSensitiveFileOptions extends SensitiveFileOptions {
  /** How many more files the read names without listing them (a read tool's "and N more"). */
  additionalFileCount?: number;
}

/**
 * Whether a `read_file` (or `notebook_read`, which asks as one) of `filePaths`
 * names a file that may hold secrets. A read naming files it does not list
 * (`additionalFileCount`) cannot be judged, so it counts as one that does.
 *
 * Takes the read's paths. The source took the read tool's card and also
 * counted what the card said may hold secrets (`mayHoldSecrets`,
 * `leadsToSecrets`, worked out from the place the tool pinned); there is no
 * such card here, so only the paths are judged, and a caller that pins a
 * place passes `realpath`.
 */
export function readsSensitiveFile(
  filePaths: readonly string[],
  cwd: string | undefined,
  options: ReadsSensitiveFileOptions = {},
): boolean {
  const { additionalFileCount, ...fileOptions } = options;

  if (additionalFileCount) {
    return true;
  }

  return filePaths.some((filePath) => isSensitiveFile(filePath, cwd, fileOptions));
}

/** The path fields of a read's ask (`{ tool: 'readFile', path, batchFiles, additionalFileCount }`). */
interface ReadFileAsk {
  tool?: unknown;
  path?: string;
  batchFiles?: { path: string }[];
  additionalFileCount?: number;
}

/**
 * `readsSensitiveFile` over an ask's text: a `readFile` payload's `path`, its
 * `batchFiles` paths and its `additionalFileCount`. False for text that is not
 * a tool payload, or a payload of another tool.
 */
export function asksToReadSensitiveFile(text: string | undefined, cwd: string | undefined): boolean {
  let ask: ReadFileAsk | undefined;

  try {
    ask = JSON.parse(text || '{}') as ReadFileAsk;
  } catch {
    return false;
  }

  if (!ask || typeof ask !== 'object' || ask.tool !== 'readFile') {
    return false;
  }

  const paths = [...(ask.path === undefined ? [] : [ask.path]), ...(ask.batchFiles ?? []).map((file) => file.path)];

  return readsSensitiveFile(paths, cwd, { additionalFileCount: ask.additionalFileCount });
}

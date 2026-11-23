/**
 * The one list of files that may hold secrets: by name
 * (`SENSITIVE_FILE_PATTERNS`) or by a folder on their path
 * (`SENSITIVE_DIRECTORIES`), and `isSensitivePath`, which applies it.
 *
 * Taken from the source's inline-completion access gate, where the list is
 * the deny-by-default step "a sensitive filename or directory -> deny" and is
 * shared with every other reader that keeps such files from the model. Only
 * the list and its matcher are here, not the gate.
 */

/**
 * Filenames and globs that never leave the machine.
 *
 * Owned here rather than in an ignore-file controller, because the
 * controller's job is "what did the user ask us to ignore" and this list's job
 * is "what must never be sent regardless of what the user configured".
 */
export const SENSITIVE_FILE_PATTERNS: readonly string[] = [
  '.env',
  '.env.*',
  '*.env',
  '*.key',
  '*.pem',
  '*.p12',
  '*.pfx',
  '*.crt',
  '*.cer',
  '*.jks',
  '*.keystore',
  '*.truststore',
  '*.secret',
  '*.secrets',
  'credentials',
  'credentials.*',
  'auth.json',
  'token',
  'token.*',
  '*.token',
  'id_rsa',
  'id_dsa',
  'id_ecdsa',
  'id_ed25519',
  '*.ppk',
  '*.gpg',
  '*.db',
  '*.sqlite',
  '*.sqlite3',
  'docker-compose.override.yml',
  'docker-compose.override.yaml',
];

/** Directory names anywhere in the path that deny every file beneath them. */
export const SENSITIVE_DIRECTORIES: readonly string[] = [
  '.aws',
  '.gcp',
  '.azure',
  '.kube',
  '.docker',
  '.ssh',
  '.gnupg',
  'secrets',
  '.secrets',
  'private',
  '.private',
  'certs',
  'certificates',
  'keys',
];

/** Glob match for the simple `*`-only patterns above. No other metacharacter is supported. */
function matchesGlob(name: string, pattern: string): boolean {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');

  return new RegExp(`^${escaped}$`, 'i').test(name);
}

/**
 * Whether a path (relative, forward slashes) may hold secrets: a folder on it
 * is one of `SENSITIVE_DIRECTORIES`, or its name matches one of
 * `SENSITIVE_FILE_PATTERNS`. An empty path counts.
 */
export function isSensitivePath(relativePosixPath: string): boolean {
  const segments = relativePosixPath.split('/').filter((segment) => segment.length > 0);

  if (segments.length === 0) {
    return true;
  }

  const basename = segments[segments.length - 1]!;
  const directories = segments.slice(0, -1);

  if (directories.some((segment) => SENSITIVE_DIRECTORIES.includes(segment.toLowerCase()))) {
    return true;
  }

  return SENSITIVE_FILE_PATTERNS.some((pattern) => matchesGlob(basename, pattern));
}

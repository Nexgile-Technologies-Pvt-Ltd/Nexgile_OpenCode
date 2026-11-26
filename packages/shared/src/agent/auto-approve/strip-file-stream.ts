/**
 * Drops an NTFS alternate-data-stream suffix from the final segment of a path.
 *
 * On Windows, `.env::$DATA` opens the identical bytes as `.env` — the `::$DATA`
 * names the default stream — and so does `permissions.json::$DATA`. Every other
 * spelling a path comparison normalises (backslashes, `..`, absolute vs
 * relative, symlinks, 8.3 short names) still ends in the real filename; this one
 * does not. So a comparison that does not strip it lets one extra character
 * walk a write straight past a guard: `*.env` stopped matching, and so did the
 * hard deny on `~/.nexgile-opencode/permissions.json`.
 *
 * Only the LAST segment is examined, and a drive specifier is left alone: in
 * `C:/repo/.env::$DATA` the drive colon must survive and the stream colon must
 * not.
 *
 * WIN32 ONLY, like every other platform-aware decision in the permission
 * engine. A colon is a perfectly ordinary character in a POSIX filename —
 * `report:2024.txt` is a real name — and stripping there would truncate it to
 * `report`, so a rule or a guard written against the real name would stop
 * matching. That fails OPEN, which is the direction this helper exists to
 * avoid.
 *
 * Extracted rather than duplicated: `requestShape` needs it so a rule matches,
 * and `builtinGuards` needs it so a hard deny matches, and the two must agree
 * about what a path is. `stripJsonComments` was pulled out of the hooks loader
 * for exactly this reason.
 */
export function stripFileStream(filePath: string): string {
  if (process.platform !== 'win32') {
    return filePath;
  }

  const cut = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  const head = filePath.slice(0, cut + 1);
  const segment = filePath.slice(cut + 1);
  const colon = segment.indexOf(':');

  if (colon === -1) {
    return filePath;
  }

  // `C:file.txt` is a drive-relative path, not a stream reference.
  if (colon === 1 && cut === -1 && /^[A-Za-z]$/.test(segment[0]!)) {
    return filePath;
  }

  return head + segment.slice(0, colon);
}

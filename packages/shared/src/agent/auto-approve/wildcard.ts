/**
 * The one matcher the permission engine uses, for every kind of pattern.
 *
 * A permission name, a file path, a shell command and a mode slug all go through
 * this same function. That is the point: one rule shape needs one matcher, and
 * having a second one for files would reintroduce the two-vocabulary problem the
 * engine exists to remove.
 *
 * Five properties are load-bearing and each is asserted in
 * `__tests__/wildcard.test.ts`:
 *
 * 1. Backslashes become `/` on BOTH the input and the pattern, so a Windows path
 *    matches a rule a colleague wrote on macOS as `src/**`.
 * 2. Matching is case-insensitive on the platforms whose filesystem is:
 *    `win32` AND `darwin`. The rule is "be as case-sensitive as the filesystem
 *    whose files you are naming" — on Windows `Src\Foo.ts` and `src/foo.ts` are
 *    the same file, and on macOS's default APFS so are `src/Secrets.ts` and
 *    `src/secrets.ts`, so a rule written for one must not be dodged by typing
 *    the other. `file-patterns.ts` states the same principle but implements
 *    only the Windows half; a `deny` there is still re-casable on macOS.
 * 3. `*` matches anything, INCLUDING `/` and spaces. `?` matches one character.
 * 4. A pattern ending in `" *"` also matches the bare command, so
 *    `"git status *"` matches `"git status"`.
 * 5. The whole string must match — the match is anchored at both ends.
 *
 * WHY THIS IS NOT A REGEX.
 *
 * The obvious implementation compiles the pattern to `^…$` with `*` translated
 * to `.*`, and that is what this module did first. It is quietly catastrophic:
 * `.*a.*a.*a.*a…` is the textbook backtracking blow-up, and a pattern of only
 * ~20 characters takes tens of seconds to FAIL against a 40-character input.
 * That matters here specifically because a project `.nexgile/permissions.json`
 * arrives by `git clone`, so pattern text is attacker-controlled — a repository
 * could hang the app on the first tool call by shipping one rule.
 *
 * The two-pointer scan below is the standard linear glob match: it walks the
 * input once, and on a mismatch rewinds only to just after the most recent
 * `*`. Worst case is O(input x pattern) with no exponential path, so the
 * pathological pattern above is simply fast and false.
 */

/**
 * The longest pattern `match` accepts; a longer one never matches. Failing
 * closed rather than throwing keeps an oversized rule in a config file from
 * taking the engine down.
 */
export const PERMISSION_MAX_PATTERN_LENGTH = 1024;

/**
 * Whether matching should ignore case: on Windows and macOS.
 *
 * WHY `darwin` IS HERE. macOS formats APFS case-INSENSITIVE by default, so
 * `edit src/secrets.ts deny` was dodgeable by asking for `src/Secrets.ts` — the
 * same file — and `hardenRead`'s dotenv guard was dodgeable the same way. macOS
 * CAN be formatted case-sensitive, and Node has no synchronous way to ask which
 * a given volume is, so this errs case-insensitive for both. That is the safe
 * direction to be wrong in: it can only make a `deny` match MORE spellings than
 * the letter of the rule, never fewer, and the cost on a case-sensitive volume
 * is a rule that is slightly broader than written.
 */
function matchesCaseInsensitively(): boolean {
  return process.platform === 'win32' || process.platform === 'darwin';
}

/** Where a `*` last matched, so a mismatch can resume one character later. */
interface Rewind {
  patternIndex: number;
  inputIndex: number;
}

function globMatch(input: string, pattern: string, caseInsensitive: boolean): boolean {
  const text = caseInsensitive ? input.toLowerCase() : input;
  const glob = caseInsensitive ? pattern.toLowerCase() : pattern;

  let t = 0;
  let p = 0;
  let rewind: Rewind | undefined;

  while (t < text.length) {
    const token = p < glob.length ? glob[p] : undefined;

    if (token === '*') {
      // Remember this star and try to consume nothing first. Every later
      // mismatch resumes here having consumed one more character, which is
      // what keeps the whole scan linear.
      rewind = { patternIndex: p, inputIndex: t };
      p += 1;
      continue;
    }

    if (token === '?' || (token !== undefined && token === text[t])) {
      p += 1;
      t += 1;
      continue;
    }

    if (rewind) {
      rewind.inputIndex += 1;
      t = rewind.inputIndex;
      p = rewind.patternIndex + 1;
      continue;
    }

    return false;
  }

  // Trailing stars may match the empty remainder.
  while (p < glob.length && glob[p] === '*') {
    p += 1;
  }

  return p === glob.length;
}

/**
 * Whether `input` is matched by `pattern`.
 *
 * `input` is always model- or tool-supplied (a path, a command, a tool name);
 * `pattern` is always user-authored. They are never swapped, which is what stops
 * a model from authoring a rule.
 */
export function match(input: string, pattern: string): boolean {
  if (pattern.length > PERMISSION_MAX_PATTERN_LENGTH) {
    return false;
  }

  const normalizedInput = input.replaceAll('\\', '/');

  // Collapse runs of stars FIRST: `**` and `*` mean the same thing to this
  // matcher, and collapsing keeps the rewind bookkeeping to one entry per run.
  //
  // BEFORE the trailing-" *" shortcut below, and that order is load-bearing.
  // Doing it after meant the shortcut never saw `git status **` — whose last
  // two characters are `**`, not `" *"` — so the two spellings of the same
  // rule behaved differently: `git status *` covered a bare `git status` and
  // `git status **` silently did not, while the docs say the two stars mean
  // the same thing. A rule that reads as in force and is not is the one shape
  // this module exists to avoid.
  const normalizedPattern = pattern.replaceAll('\\', '/').replace(/\*{2,}/g, '*');

  // A trailing " *" should also match the bare form, so a rule written
  // `git status *` covers a plain `git status`. Handled by trying the shorter
  // form as well rather than by rewriting the pattern, because a linear glob
  // has no way to express "optional group".
  const caseInsensitive = matchesCaseInsensitively();

  if (normalizedPattern.endsWith(' *')) {
    const bare = normalizedPattern.slice(0, -2);

    if (globMatch(normalizedInput, bare, caseInsensitive)) {
      return true;
    }
  }

  return globMatch(normalizedInput, normalizedPattern, caseInsensitive);
}

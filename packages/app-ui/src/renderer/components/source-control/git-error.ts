/**
 * The errors of git that a person meets without having done anything wrong, as an i18n key. Git writes them over several
 * lines for a terminal: in a notice they run into one another and lose their end, which says what to do. Null for every
 * other error: git's own words are shown.
 */
export function gitErrorKey(message: string): string | null {
  // A machine on which nobody told git a name and an address yet; git says it in one of these ways
  if (/please tell me who you are|identity unknown|unable to auto-detect email address|empty ident name|no (?:name|email) was given and auto-detection is disabled/i.test(message)) {
    return 'sourceControl.noIdentity'
  }
  // A push while the remote has commits that were not pulled: four lines of refs and addresses, and what to do is not in them
  if (/! \[rejected\].*\((?:non-fast-forward|fetch first)\)/.test(message)) return 'sourceControl.remoteAhead'
  return null
}

/** How long a notice stays: git names files and reasons over several lines, which take longer to read than one short line. */
export function readingTime(text: string): number {
  return Math.min(30_000, Math.max(5_000, text.length * 70))
}

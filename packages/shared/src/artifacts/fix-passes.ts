/**
 * The fix passes of one message (P1 of the design parity audit): how many times the agent may write
 * an artifact again in one turn only to fix what the checks found, and what is left for the person.
 *
 * - The first write of an artifact in a turn is looked at, and its findings go back once: "fix them
 *   in one update". That update is the fix pass.
 * - The fix pass is looked at too. When it still has a finding the person would see at a glance
 *   (contrast under WCAG AA, cut-off or overflowing text: `isStickyFinding`), it gets one more pass,
 *   for only those. Every other finding is reported and not sent back.
 * - The pass after that is the last: whatever it still finds is reported, never sent back, and the
 *   sticky findings it leaves are kept on the version (`ArtifactVersionCheck.left`) so the artifact's
 *   card shows them to the person instead of their shipping silently (both live runs of the audit
 *   shipped a 1:1 contrast and an overlapping title).
 *
 * The writes of one turn fold into one version (`updateArtifact` with `fold`), so the passes never
 * show the person versions 2 to 8 of one request. Pure and browser-safe.
 */

/** Which of a turn's writes of an artifact a version is: the first, the fix pass, or a later one. */
export type ArtifactCheckPass = 'first' | 'fix' | 'last'

/** The pass of a write, from how many writes of the same artifact the agent made earlier in its turn. */
export function checkPassOf(writesBefore: number): ArtifactCheckPass {
  if (writesBefore <= 0) return 'first'
  return writesBefore === 1 ? 'fix' : 'last'
}

/**
 * Finding kinds that earn the fix pass a second, targeted pass and, when they still stay, a line on
 * the card: the render check's `contrast`, `cut-off` and `overflow`, and the design rules' `text-fit`
 * (a text box too short for its words: the audit's overlapping title).
 */
export const STICKY_FINDING_KINDS: ReadonlySet<string> = new Set(['contrast', 'cut-off', 'overflow', 'text-fit'])

export function isStickyFinding(finding: { kind: string }): boolean {
  return STICKY_FINDING_KINDS.has(finding.kind)
}

/** The sticky findings of `findings`, each line once. */
export function stickyFindings<T extends { kind: string; text: string }>(findings: readonly T[]): T[] {
  const seen = new Set<string>()
  return findings.filter((finding) => isStickyFinding(finding) && !seen.has(finding.text) && !!seen.add(finding.text))
}

/** What a sticky kind is called on the card and in the result: "contrast", "cut-off text", "overflow". */
export type StickyFindingLabel = 'contrast' | 'cutOff' | 'overflow'

export function stickyFindingLabel(kind: string): StickyFindingLabel | null {
  if (kind === 'contrast') return 'contrast'
  if (kind === 'cut-off' || kind === 'text-fit') return 'cutOff'
  if (kind === 'overflow') return 'overflow'
  return null
}

const LABEL_WORDS: Record<StickyFindingLabel, string> = { contrast: 'contrast', cutOff: 'cut-off text', overflow: 'overflow' }

/** "contrast and cut-off text": the kinds of `findings`, in a fixed order, for the result's words. */
export function stickyKindsText(findings: readonly { kind: string }[]): string {
  const labels = (['contrast', 'cutOff', 'overflow'] as const).filter((label) => findings.some((finding) => stickyFindingLabel(finding.kind) === label))
  const words = labels.map((label) => LABEL_WORDS[label])
  return words.length <= 1 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
}

/** What the first write's findings ask for: one update, the fix pass. */
export const FIRST_PASS_ASK =
  'Fix them in one update of this artifact, and keep what the person asked for in so many words. That update is the one fix pass: it is checked too, and only contrast or cut-off text it still has gets one more pass. Never update the artifact again only to look at it.'

/**
 * What the fix pass's own check says when it still finds something: one more pass for only the
 * sticky findings, or (none of those) the findings stay.
 */
export function fixPassText(findings: readonly { kind: string }[]): string {
  const sticky = findings.filter(isStickyFinding)
  if (sticky.length === 0) return LAST_PASS_TEXT
  return `This version was your fix pass, and it still has ${stickyKindsText(sticky)} the person would see. Fix only ${sticky.length === 1 ? 'that finding' : 'those findings'} in one more update of this artifact: it is your last pass, and what it leaves is shown on the artifact's card. Leave the other findings as they are.`
}

/** What a later pass's check says: reported, never sent back. */
export const LAST_PASS_TEXT =
  "This version was your fix pass, so these are reported and not sent back: say in your reply what is left, and never update the artifact again only for them. Contrast or cut-off text left here is shown on the artifact's card."

/** The line a check ends with for `pass` and what it found (nothing when it found nothing). */
export function passInstruction(pass: ArtifactCheckPass, findings: readonly { kind: string }[]): string | null {
  if (findings.length === 0) return null
  if (pass === 'first') return FIRST_PASS_ASK
  return pass === 'fix' ? fixPassText(findings) : LAST_PASS_TEXT
}

/**
 * What a write in a turn that already wrote this artifact says of its version: the earlier write
 * was folded into it, so the person gets one version for the message.
 */
export function foldedVersionNote(version: number): string {
  return `Your earlier write of this artifact in this turn was replaced, not kept as another version: the person gets version ${version} for this message. Use base ${version} for any further update.`
}

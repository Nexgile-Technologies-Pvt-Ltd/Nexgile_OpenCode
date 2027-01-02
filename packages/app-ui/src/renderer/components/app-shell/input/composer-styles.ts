import type { PermissionMode } from '@nexgile/shared/agent/modes'

/**
 * Shared composer materials (design spec §7.5, mockup `.composer` / `.cx-bar`).
 * Role utilities only — no palette colors, literal shadows or durations.
 */

/**
 * Toolbar chip, as Claude Code draws the controls under its composer: a 28px ghost button with
 * an 8px radius (not a pill), the icon and a word side by side in 13px, the icon in the label's
 * secondary tone so it reads at a glance; hover fills it.
 * `input-toolbar-btn` is the compact hook in index.css (36px targets ≤ 768px).
 * `motion-press`: hover-in instant, hover-out 100ms, press .97.
 */
export const COMPOSER_CHIP = [
  'input-toolbar-btn motion-press inline-flex h-control min-w-0 items-center gap-1.5 rounded-md px-2',
  'text-label-sm font-medium text-secondary select-none',
  'hover:bg-fill-hover hover:text-foreground data-[state=open]:bg-fill-hover data-[state=open]:text-foreground',
  'disabled:pointer-events-none disabled:text-disabled',
  "[&_svg:not([class*='text-'])]:text-secondary",
].join(' ')

/**
 * The message box's material, wherever one is drawn (desktop card, compact box, playground):
 * a single border that can be seen (3 to 1) and turns teal on focus, two pixels wide while somebody writes: the outline lies on the
 * border, so that the box shows one line and not two or three.
 */
export const COMPOSER_SURFACE = [
  'border border-[color:var(--border-control)] bg-raised focus-within:border-focus',
  'has-[:is(textarea,input,[contenteditable=true]):focus-visible]:outline-2 has-[:is(textarea,input,[contenteditable=true]):focus-visible]:-outline-offset-1 has-[:is(textarea,input,[contenteditable=true]):focus-visible]:outline-focus',
].join(' ')

/** The box of the panel in use lifts with a soft shadow (no ring); other panels' boxes sit flat. */
export const COMPOSER_LIFT = 'shadow-lift-1'

/**
 * The message box (desktop), the same everywhere (FreeFormInput's chat box, ComposerCard's boxes):
 * one raised card holding "+", the words and Send. Add COMPOSER_LIFT for the box of the panel in use.
 */
export const COMPOSER_CARD = `relative flex min-h-0 items-stretch gap-1 rounded-2xl ${COMPOSER_SURFACE} pl-1.5`

/** "+" and Send in the card: they keep to the words' last line (a 28px button on a 24px line). */
export const COMPOSER_CARD_EDGE = 'flex shrink-0 items-end pb-[11px]'

/** The box's choices (folder, mode, model, effort) on a row under the card, as the chat's. */
export const COMPOSER_TOOLBAR_ROW = 'flex max-[16rem]:flex-wrap items-center gap-1 px-0.5 pt-1.5'

/**
 * Permission-mode chip tones: Explore neutral, Ask "needs you" amber, Guarded success,
 * Execute accent. Text roles are contrast-solved on their own tints.
 */
export const MODE_CHIP_TONE: Record<PermissionMode, string> = {
  safe: 'bg-fill-hover text-secondary',
  ask: 'bg-info-tint text-info',
  'accept-edits': 'bg-info-tint text-info',
  guarded: 'bg-success-tint text-success',
  'allow-all': 'bg-accent-tint text-accent',
}

/** Icon tone for the same modes when shown on a neutral row (menus, drawers). */
export const MODE_ICON_TONE: Record<PermissionMode, string> = {
  safe: 'text-secondary',
  ask: 'text-info',
  'accept-edits': 'text-info',
  guarded: 'text-success',
  'allow-all': 'text-accent',
}

/** A mode this build does not know (newer server) is shown as Ask, matching the selectors. */
export function knownMode(mode: PermissionMode): PermissionMode {
  return Object.hasOwn(MODE_CHIP_TONE, mode) ? mode : 'ask'
}

/**
 * Quiet metadata chip for the row above the composer (status, labels, Info, background tasks):
 * 24px, opaque raised fill + hairline so stacked chips never show through each other.
 */
export const COMPOSER_META_CHIP = [
  'motion-press state-overlay inline-flex h-control-sm shrink-0 items-center gap-1.5 rounded-full px-2.5',
  'bg-raised text-label-sm font-medium text-secondary ring-1 ring-inset ring-border select-none',
  'data-[state=open]:text-foreground',
].join(' ')

/**
 * CSS for what `@pierre/diffs` draws around the code of a file's diff, given to it as `unsafeCSS`.
 *
 * It writes the numbers of the lines in a mix of the theme's text and background, those of added and removed lines and
 * the two sums in the header in the theme's green and red. In most themes that is too pale (2.9:1 for an added line in
 * `github-light`). So they keep their hue and get a lightness that can be read on every theme's background: a grey for
 * the numbers, as the bar beside a number has the green or red too.
 *
 * The header writes the file's path from right to left, to cut a long one at its start. A sign of no script at the edge
 * of the path (the first `/` of an absolute path, the dot of `.github`) would move to the other side: a left-to-right
 * mark on each side keeps it where it belongs.
 */
const PATH_READS_LEFT_TO_RIGHT =
  '[data-title]::before, [data-title]::after, [data-prev-name]::before, [data-prev-name]::after { content: "\\200e"; }'

const lightness = (color: string, light: number, dark: number) => `light-dark(oklch(from ${color} ${light} c h / 1), oklch(from ${color} ${dark} c h / 1))`

const NUMBERS_CAN_BE_READ = [
  `[data-column-number] { color: ${lightness('var(--diffs-fg)', 0.53, 0.72)}; }`,
  `[data-line-type='change-addition'] [data-column-number], [data-line-type='change-deletion'] [data-column-number] { color: ${lightness('var(--diffs-fg)', 0.48, 0.83)}; }`,
  `[data-diffs-header] [data-additions-count] { color: ${lightness('var(--diffs-addition-base)', 0.5, 0.75)}; }`,
  `[data-diffs-header] [data-deletions-count] { color: ${lightness('var(--diffs-deletion-base)', 0.5, 0.75)}; }`,
].join(' ')

const CLICKABLE = '[data-diffs-header] { cursor: pointer; } [data-diffs-header]:hover [data-title] { text-decoration: underline; }'

export function diffHeaderCss(clickable: boolean): string {
  return [PATH_READS_LEFT_TO_RIGHT, NUMBERS_CAN_BE_READ, ...(clickable ? [CLICKABLE] : [])].join(' ')
}

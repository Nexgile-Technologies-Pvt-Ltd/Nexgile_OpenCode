/**
 * CSS for the header that `@pierre/diffs` draws over a file's diff, given to it as `unsafeCSS`.
 *
 * The header writes the file's path from right to left, to cut a long one at its start. A sign of no script at the edge
 * of the path (the first `/` of an absolute path, the dot of `.github`) would move to the other side: a left-to-right
 * mark on each side keeps it where it belongs.
 */
const PATH_READS_LEFT_TO_RIGHT =
  '[data-title]::before, [data-title]::after, [data-prev-name]::before, [data-prev-name]::after { content: "\\200e"; }'

const CLICKABLE = '[data-diffs-header] { cursor: pointer; } [data-diffs-header]:hover [data-title] { text-decoration: underline; }'

export function diffHeaderCss(clickable: boolean): string {
  return clickable ? `${PATH_READS_LEFT_TO_RIGHT} ${CLICKABLE}` : PATH_READS_LEFT_TO_RIGHT
}

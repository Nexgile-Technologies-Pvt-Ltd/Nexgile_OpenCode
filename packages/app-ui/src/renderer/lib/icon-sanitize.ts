/**
 * Source and skill icons drawn inline (`entity-icon.tsx` through `icon-cache.ts`), so CSS colour
 * classes reach `currentColor`. In the cloud these files come from the connected repository, so
 * they are cleaned by DOMPurify (`sanitizeInlineSvg`, WEB-10 step 7) instead of the regular
 * expressions used before, which let an unquoted handler (`<svg onload=alert(1)>`) through. The
 * root's `width` and `height` are removed so the icon fills its box.
 */
import { sanitizeInlineSvg } from '@nexgile/ui/sanitize-inline-svg'

/** The icon cleaned for `dangerouslySetInnerHTML`, or `''` when nothing safe is left. */
export function sanitizeSvgForInline(svg: string): string {
  return sanitizeInlineSvg(svg, { stripSize: true })
}

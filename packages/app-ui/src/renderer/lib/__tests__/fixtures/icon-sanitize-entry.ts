/**
 * Browser entry of icon-sanitize.test.ts: the icon sanitiser, and the regular expressions it
 * replaced (copied from icon-cache.ts before WEB-10) so the test can record what they let through.
 */
import { sanitizeSvgForInline } from '../../icon-sanitize'

function legacySanitizeSvgForInline(svg: string): string {
  return svg
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/on\w+="[^"]*"/gi, '')
    .replace(/on\w+='[^']*'/gi, '')
    .replace(/javascript:/gi, '')
    .replace(/\s+width="[^"]*"/gi, '')
    .replace(/\s+height="[^"]*"/gi, '')
}

;(window as unknown as { __icons: unknown }).__icons = { sanitizeSvgForInline, legacySanitizeSvgForInline }
;(window as unknown as { __sandboxReady: boolean }).__sandboxReady = true

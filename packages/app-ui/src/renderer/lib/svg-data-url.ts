/**
 * An SVG's text as an address a picture can show. `btoa` alone takes Latin-1 only: an icon with "水" or an emoji in it
 * threw, and the icon stayed empty.
 */
export function svgDataUrl(svg: string): string {
  let binary = ''
  for (const byte of new TextEncoder().encode(svg)) binary += String.fromCharCode(byte)
  return `data:image/svg+xml;base64,${btoa(binary)}`
}

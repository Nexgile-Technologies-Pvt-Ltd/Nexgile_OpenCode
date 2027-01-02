/** The file name an answer gives, or `fallback`: only a plain name. */
export function fileNameOf(disposition: string | null, fallback: string): string {
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition ?? '')?.[1]
  let name = /filename="([^"]+)"/.exec(disposition ?? '')?.[1] ?? ''
  if (star) {
    try {
      name = decodeURIComponent(star)
    } catch {
      // the plain one
    }
  }
  return name.replace(/[\\/\p{Cc}]/gu, '_').trim() || fallback
}

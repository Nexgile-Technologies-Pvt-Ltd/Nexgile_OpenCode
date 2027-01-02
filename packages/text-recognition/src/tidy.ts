/** So much more may be taken before it is tidied. */
const ROOM = 150_000_000
let least = 0

/**
 * Gives back the pictures that nobody needs any more. By itself the program does it only when its memory is about twice as large as after the last time. After
 * the photo of an iPhone with 48 million dots that was 1.8 GB, more than the process that reads pages may have, and nobody read the photo.
 */
export function tidy(): void {
  const now = process.memoryUsage.rss()
  if (now - least >= ROOM) {
    Bun.gc(true)
    least = process.memoryUsage.rss()
  } else least = Math.min(least, now)
}

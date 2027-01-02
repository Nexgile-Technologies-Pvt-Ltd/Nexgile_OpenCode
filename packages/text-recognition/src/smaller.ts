/**
 * A picture with fewer dots, each of them the average of all that lay there. A photo of 48 million dots fills 195 MB: making it smaller through a PNG and
 * Bun would need that room four times over, and the process that opens it may not have it.
 */
import type { Dots } from './picture.ts'

/** Where each of `from` dots in a row goes among `to`: its place, and how much of it falls there. The rest falls into the next place. */
function sharesOf(from: number, to: number): { places: Int32Array; shares: Float32Array } {
  const [places, shares] = [new Int32Array(from), new Float32Array(from)]
  for (let i = 0; i < from; i++) {
    const [start, end] = [(i * to) / from, ((i + 1) * to) / from]
    const place = Math.min(to - 1, Math.floor(start))
    places[i] = place
    shares[i] = end <= place + 1 || place === to - 1 ? 1 : (place + 1 - start) / (end - start)
  }
  return { places, shares }
}

/** At most as large as it is: the same picture when nothing has to be done. */
export function smallerDots(dots: Dots, width: number, height: number): Dots {
  if (width >= dots.width && height >= dots.height) return dots
  const { data, channels } = dots
  const [across, down] = [sharesOf(dots.width, width), sharesOf(dots.height, height)]
  const out = new Uint8Array(width * height * channels)
  const stride = width * channels
  const all = (dots.width / width) * (dots.height / height)
  // the line of the smaller picture that is being filled, and the next one. Each has one place more, into which nothing falls
  let [sum, next] = [new Float32Array(stride + channels), new Float32Array(stride + channels)]
  const line = new Float32Array(stride + channels)
  for (let y = 0, at = 0; y < dots.height; y++) {
    line.fill(0)
    for (let x = 0; x < dots.width; x++) {
      const to = across.places[x]! * channels
      const share = across.shares[x]!
      for (let i = 0; i < channels; i++, at++) {
        const value = data[at]!
        line[to + i]! += value * share
        if (share < 1) line[to + channels + i]! += value * (1 - share)
      }
    }
    const share = down.shares[y]!
    for (let i = 0; i < stride; i++) {
      sum[i]! += line[i]! * share
      if (share < 1) next[i]! += line[i]! * (1 - share)
    }
    const row = down.places[y]!
    if (y === dots.height - 1 || down.places[y + 1]! > row) {
      for (let i = 0; i < stride; i++) out[row * stride + i] = Math.round(sum[i]! / all)
      ;[sum, next] = [next, sum]
      next.fill(0)
    }
  }
  return { data: out, width, height, channels }
}

/** Made-up 3D models for the browser tests (SHW-8): a housing with a post, once in each format, and one with as many triangles as a test wants. */
import { glbOf, gltfOf, housing, objOf, stlOf } from '../../../../packages/shared/src/model-3d/__tests__/samples.ts'

export { glbOf, gltfOf, housing, objOf, stlOf }

/** A wavy ball of about `count` triangles, 80 mm wide. */
export function ball(count: number): ReturnType<typeof housing> {
  const steps = Math.round(Math.sqrt(count / 2))
  const at = (i: number, j: number) => {
    const [a, b] = [(i / steps) * 2 * Math.PI, (j / steps) * Math.PI]
    const r = 40 + 3 * Math.sin(8 * a) * Math.sin(6 * b)
    return [r * Math.sin(b) * Math.cos(a), r * Math.sin(b) * Math.sin(a), r * Math.cos(b)] as const
  }
  return Array.from({ length: steps * steps }, (_, n) => {
    const [i, j] = [Math.floor(n / steps), n % steps]
    return [[at(i, j), at(i + 1, j), at(i + 1, j + 1)], [at(i, j), at(i + 1, j + 1), at(i, j + 1)]] as ReturnType<typeof housing>
  }).flat()
}

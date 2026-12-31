import { assertTriangles, breather, broken, type Model, modelOf, type ModelPart } from './model.ts'

const GREY = [0.68, 0.74, 0.76] as const

/** The colours of a material file (`.mtl`): `Kd` of each `newmtl`. */
export function readMtl(text: string): Map<string, readonly [number, number, number]> {
  const colors = new Map<string, readonly [number, number, number]>()
  let name = ''
  for (const line of text.split(/\r?\n/)) {
    const [word, ...rest] = line.trim().split(/\s+/)
    if (word === 'newmtl') name = rest.join(' ')
    if (word === 'Kd' && name) {
      const [red, green, blue] = rest.map(Number)
      if ([red, green, blue].every(Number.isFinite)) colors.set(name, [red!, green!, blue!])
    }
  }
  return colors
}

/** The material files that an OBJ file names. */
export const mtlNamesOf = (text: string): string[] => [...text.matchAll(/^[ \t]*mtllib[ \t]+(\S[^\r\n]*)/gm)].map(one => one[1]!.trim())

export async function readObj(text: string, materials: ReadonlyMap<string, readonly [number, number, number]> = new Map()): Promise<Model> {
  const corners: number[] = []
  const byMaterial = new Map<string, number[]>()
  let faces = byMaterial.set('', []).get('')!
  let triangles = 0
  let from = 0
  let lines = 0
  const rest = breather()
  while (from < text.length) {
    if (++lines % 2_000 === 0) await rest()
    let end = text.indexOf('\n', from)
    if (end < 0) end = text.length
    const line = text.slice(from, end).trim()
    from = end + 1
    if (line.startsWith('v ') || line.startsWith('v\t')) {
      const [, x, y, z] = line.split(/\s+/)
      corners.push(Number(x), Number(y), Number(z))
    } else if (line.startsWith('f ') || line.startsWith('f\t')) {
      const face = line.split(/\s+/).slice(1).map((corner) => {
        const number = Number(corner.split('/', 1)[0])
        const at = number < 0 ? corners.length / 3 + number : number - 1
        if (!Number.isInteger(at) || at < 0 || at * 3 >= corners.length) throw broken(`a face names a corner that is not there (${corner.slice(0, 20)})`)
        return at
      })
      for (let i = 2; i < face.length; i++) faces.push(face[0]!, face[i - 1]!, face[i]!)
      triangles += Math.max(0, face.length - 2)
      assertTriangles(triangles)
    } else if (line.startsWith('usemtl')) {
      const name = line.slice(6).trim()
      faces = byMaterial.get(name) ?? byMaterial.set(name, []).get(name)!
    }
  }
  const positions = new Float32Array(corners)
  const parts: ModelPart[] = [...byMaterial].filter(([, list]) => list.length > 0).map(([name, list]) => ({ positions, indices: new Uint32Array(list), color: materials.get(name) ?? GREY }))
  return modelOf('obj', parts, null, 'y')
}

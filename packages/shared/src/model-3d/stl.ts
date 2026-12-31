import { assertTriangles, broken, type Model, modelOf } from './model.ts'

const GREY = [0.68, 0.74, 0.76] as const

/** An STL file as text begins with `solid`, but so do some binary ones. Those have a zero in the number of their triangles, which no text has. */
export function readStl(bytes: Uint8Array, most?: number): Model {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const count = bytes.byteLength >= 84 ? view.getUint32(80, true) : -1
  const isText = /^\s*solid/.test(String.fromCharCode(...bytes.subarray(0, 80))) && !bytes.subarray(0, 84).includes(0)
  if (isText) return readText(new TextDecoder().decode(bytes), most)
  if (count < 0) throw broken('it ends within its header')
  assertTriangles(count, most)
  if (bytes.byteLength < 84 + count * 50) throw broken(`it says ${count} triangles and ends before them`)
  const positions = new Float32Array(count * 9)
  for (let triangle = 0, at = 84, to = 0; triangle < count; triangle++, at += 50) {
    for (let i = 0; i < 9; i++) positions[to++] = view.getFloat32(at + 12 + i * 4, true)
  }
  return modelOf('stl', [{ positions, indices: null, color: GREY }], null, 'z')
}

function readText(text: string, most?: number): Model {
  const numbers: number[] = []
  const vertex = /\bvertex[ \t]+(\S+)[ \t]+(\S+)[ \t]+(\S+)/g
  for (let one = vertex.exec(text); one; one = vertex.exec(text)) {
    numbers.push(Number(one[1]), Number(one[2]), Number(one[3]))
    if (numbers.length % 90_000 === 0) assertTriangles(numbers.length / 9, most)
  }
  if (numbers.length % 9 !== 0) throw broken('a triangle has fewer than three corners')
  return modelOf('stl', [{ positions: new Float32Array(numbers), indices: null, color: GREY }], null, 'z')
}

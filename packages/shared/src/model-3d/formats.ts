/** The 3D files that are shown and drawn, by the end of their names: all that the start of the app needs to know of them. */
export const MODEL_FORMATS = ['gltf', 'glb', 'stl', 'obj'] as const
export type ModelFormat = (typeof MODEL_FORMATS)[number]

export function modelFormatOf(name: string): ModelFormat | null {
  const end = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  return (MODEL_FORMATS as readonly string[]).includes(end) ? (end as ModelFormat) : null
}

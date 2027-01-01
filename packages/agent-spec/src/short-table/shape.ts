import type { DataSchema } from '../schema/data.ts'

/** Whether a value of this shape can hold a list of objects: only such a list is shorter with its names once. */
export function holdsRows(shape: DataSchema): boolean {
  if (shape.type === 'array') return shape.items.type === 'object' || holdsRows(shape.items)
  return shape.type === 'object' && Object.values(shape.properties).some(holdsRows)
}

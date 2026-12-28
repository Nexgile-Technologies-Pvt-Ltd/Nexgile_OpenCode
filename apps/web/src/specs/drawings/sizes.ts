/** The sizes in which a clickable design is tried, and the one of a slide (KNW-5), in CSS pixels. */
export type DrawingSize = 'phone' | 'tablet' | 'computer'

export const DRAWING_SIZES: Readonly<Record<DrawingSize, { width: number; height: number }>> = {
  phone: { width: 390, height: 780 },
  tablet: { width: 820, height: 1100 },
  computer: { width: 1280, height: 800 },
}
export const SLIDE = { width: 1280, height: 720 } as const

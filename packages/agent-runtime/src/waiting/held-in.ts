/**
 * In which areas a program has held something since it began. At its end it gives back what it still holds there, and asks nowhere else: with 200 areas that was
 * most of the time that the end of a program took.
 */
export class HeldIn {
  private readonly areas = new Set<string>()

  /** `taken`: what this area gave. Whoever hears no answer may have taken something all the same. */
  async take<T>(areaId: string, taken: Promise<T | null>): Promise<T | null> {
    try {
      const one = await taken
      if (one !== null) this.areas.add(areaId)
      return one
    } catch (error) {
      this.areas.add(areaId)
      throw error
    }
  }

  /** One area after the other. What goes wrong in one does not stop the others: what it holds there is free after its time. */
  async letGo(ofArea: (areaId: string) => Promise<unknown>): Promise<void> {
    for (const areaId of this.areas) await ofArea(areaId).catch(() => {})
  }
}

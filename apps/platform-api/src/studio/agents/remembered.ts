/** Something that never changes, by its name, as long as there is room. The one used last stays longest. */
export class Remembered<T> {
  private readonly all = new Map<string, T>()

  constructor(private readonly most: number) {}

  get(key: string): T | undefined {
    const value = this.all.get(key)
    if (value !== undefined) {
      this.all.delete(key)
      this.all.set(key, value)
    }
    return value
  }

  set(key: string, value: T): void {
    this.all.delete(key)
    this.all.set(key, value)
    if (this.all.size > this.most) this.all.delete(this.all.keys().next().value!)
  }

  clear(): void {
    this.all.clear()
  }
}

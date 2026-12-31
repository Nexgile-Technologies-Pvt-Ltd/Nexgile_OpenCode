/** Things that are chosen from a list (`PickRows.tsx`), by their id. */
export interface Named {
  id: string
  name: string
}

/** With it, or without it when it was there. */
export const toggled = (all: readonly Named[], one: Named): Named[] => (all.some((other) => other.id === one.id) ? all.filter((other) => other.id !== one.id) : [...all, one])

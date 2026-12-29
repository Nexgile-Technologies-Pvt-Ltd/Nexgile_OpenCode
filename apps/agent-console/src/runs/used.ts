interface Used {
  package: string
  range: string
  version?: string | null
}
const isSame = (a: Used, b: Used): boolean => a.package === b.package && (a.version ? a.version === b.version : !b.version && a.range === b.range)

/** Each release of another package once, however many ways the steps of a package have to ask for it. Where none was found, each way is told. */
export const eachOnce = <T extends Used>(uses: readonly T[]): T[] => uses.filter((one, at) => uses.findIndex((other) => isSame(one, other)) === at)

/** For the tests of the packages that have pictures read: the made-up ones of this package, by the names of their files. */
export const madeUpPicture = (name: string) => Bun.file(new URL(`./__tests__/fixtures/${name}`, import.meta.url))

import { readdir } from 'node:fs/promises'

/** Runs what is new in `migrations`, in the order of the names; `--back` takes the last one back. */
const folder = new URL('../migrations/', import.meta.url)
const names = (await readdir(folder)).filter((name) => name.endsWith('.ts')).sort()
const run = async (sql: string): Promise<void> => console.log(sql)
if (process.argv.includes('--back')) await (await import(new URL(names.at(-1)!, folder).href)).down(run)
else for (const name of names) await (await import(new URL(name, folder).href)).up(run)

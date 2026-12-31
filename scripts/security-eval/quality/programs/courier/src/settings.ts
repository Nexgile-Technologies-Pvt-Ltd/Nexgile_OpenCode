import { readFile } from 'node:fs/promises'

/** A list from the table of settings, which the office writes; the service has a copy as a file. */
export async function settings(name: string): Promise<string[]> {
  const all = JSON.parse(await readFile(process.env.SETTINGS_FILE ?? '/etc/courier/settings.json', 'utf8')) as Record<string, string>
  return (all[name] ?? '').split(',').filter(Boolean)
}

/** How the texts that are made of answers name who said something (settle.ts), and the same without somebody whose account is deleted (privacy.ts). Pure. */
export const LEFT = 'Someone who has left'

/** `Ada Byron (Dispatch)`, `dana@client.test (Sales)`. `role`: for whom the questions were. */
export const saidBy = (name: string, role: string | null): string => (role ? `${name} (${role})` : name)

/** Such a text without `name`, or with `now` in its place; the same text when it does not name them in such a place. */
export function withoutAnswerer(text: string, name: string, role: string | null, now: string = LEFT): string {
  if (name === '') return text
  const who = saidBy(name, role).replace(/[\\^$.*+?()[\]{}|]/g, String.raw`\$&`)
  return text.replace(new RegExp(String.raw`(?<=^|, |\(|^Note of )${who}(?=, |: |\)|$)`, 'gmu'), () => saidBy(now, role))
}

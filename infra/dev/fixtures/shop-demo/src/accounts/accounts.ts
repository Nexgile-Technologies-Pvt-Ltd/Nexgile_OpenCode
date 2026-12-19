export interface Account {
  id: string
  email: string
  passwordHash: string
}

const accounts = new Map<string, Account>()

/** Signs a customer up. An address is used once; a password has at least 12 characters. */
export async function signUp(email: string, password: string): Promise<Account> {
  const address = email.trim().toLowerCase()
  if ([...accounts.values()].some((a) => a.email === address)) throw new Error('email_taken')
  if (password.length < 12) throw new Error('password_too_short')
  const account = { id: crypto.randomUUID(), email: address, passwordHash: await Bun.password.hash(password) }
  accounts.set(account.id, account)
  return account
}

export async function checkPassword(email: string, password: string): Promise<Account | null> {
  const account = [...accounts.values()].find((a) => a.email === email.trim().toLowerCase())
  return account && (await Bun.password.verify(password, account.passwordHash)) ? account : null
}

export function accountById(id: string): Account | undefined {
  return accounts.get(id)
}

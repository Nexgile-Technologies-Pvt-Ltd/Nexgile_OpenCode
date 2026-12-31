import type { Table } from '../../../packages/common/src/table.ts'

export interface HomeAddress {
  name: string
  street: string
  postcode: string
  town: string
}

export interface Account {
  id: string
  email: string
  name: string
  passwordHash: string
  /** The last address, so that nobody types it twice. */
  address: HomeAddress | null
  madeAt: string
  /** Wrong passwords in a row. */
  wrongTries: number
  blockedUntil: string | null
}

/** One account for each address: the address is the id of this record. */
export interface EmailOwner {
  id: string
  accountId: string
}

export interface AccountTables {
  accounts: Table<Account>
  emails: Table<EmailOwner>
}

export const emailKey = (email: string): string => email.trim().toLowerCase()

export async function accountOf({ accounts, emails }: AccountTables, email: string): Promise<Account | null> {
  const owner = await emails.get(emailKey(email))
  return owner && accounts.get(owner.accountId)
}

/** What a page may know. */
export const shownAccount = ({ id, email, name, address }: Account): Pick<Account, 'id' | 'email' | 'name' | 'address'> => ({ id, email, name, address })

export interface Order {
  number: string
  customerNo: number
  name: string
  placedOn: string
  paidOn: string | null
  packedOn: string | null
  /** In cents, with the tax. */
  total: number
}

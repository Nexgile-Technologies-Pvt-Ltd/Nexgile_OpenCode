/** The address of a service of SAP, as somebody writes it into the settings. */

/** `API_SALES_ORDER_SRV` out of the address of a service of version 2, `purchaseorder` out of one of version 4. */
export function serviceName(path: string): string {
  const parts = path.split('/').filter((part) => part !== '').map((part) => part.replace(/;.*$/, ''))
  return /^\d{4}$/.test(parts.at(-1)!) && parts.length > 1 ? parts.at(-2)! : parts.at(-1)!
}
const SERVICE = /^(?:\/[\w.~-]+(?:;[\w=.,-]+)?){2,10}$/
export const isService = (path: string): boolean => path.length <= 300 && SERVICE.test(path) && !path.split('/').some((part) => part === '.' || part === '..')

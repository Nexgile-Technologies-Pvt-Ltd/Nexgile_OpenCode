/** What a system gives as an address can be anything. Only one of these becomes a link. */
export const isWeb = (address: string): boolean => URL.canParse(address) && new URL(address).protocol === 'https:'

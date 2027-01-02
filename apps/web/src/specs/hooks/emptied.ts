/** A field once what was sent from it is stored: empty, unless somebody has typed on in it meanwhile. */
export const emptied = (sent: string) => (now: string): string => (now === sent ? '' : now)

/** What leads to an address from the page that is open, in its order. A name and "Show" in one row may both do. */
export const linksTo = (href: string): HTMLAnchorElement[] => [...document.querySelectorAll<HTMLAnchorElement>(`main a[href="${CSS.escape(href)}"]`)]

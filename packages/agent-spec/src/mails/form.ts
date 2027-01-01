/**
 * The two parts of an email's HTML that Outlook on Windows draws in another way than every other program, because it draws with Word: it knows no `max-width`, and
 * it gives a link no room around its words. Whoever writes an email takes them from here. What goes in is HTML already: the caller has escaped it.
 */
export const MAIL_FONT = "system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"

/** `inside`, at most so many pixels wide, and narrower on a telephone. The table says it to Outlook, and nobody else reads it. */
export const inMailWidth = (width: number, inside: string): string =>
  `<!--[if mso]><table role="presentation" align="center" width="${width}" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]--><div style="max-width:${width}px;margin:0 auto;text-align:left">${inside}</div><!--[if mso]></td></tr></table><![endif]-->`

/** A link that looks like a button: a cell with a colour, and it has the room around the words for Outlook. Other programs give it to the link, so that all of it can be pressed. */
export const mailButton = ({ link, words, ground, letters, margin = '0 0 16px' }: { link: string; words: string; /** `#0f766e` */ ground: string; letters: string; margin?: string }): string =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:${margin};border-collapse:separate"><tr><td class="nx-button" align="center" bgcolor="${ground}" style="background-color:${ground};border-radius:8px;mso-padding-alt:13px 22px"><a href="${link}" target="_blank" dir="auto" style="display:inline-block;padding:13px 22px;font-family:${MAIL_FONT};font-size:16px;line-height:1.3;font-weight:600;letter-spacing:0;text-transform:none;color:${letters};text-decoration:none">${words}</a></td></tr></table>`

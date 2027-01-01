export async function mail(to: string, subject: string, text: string): Promise<void> {
  await fetch(process.env.MAIL_URL ?? 'http://mail:8025/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ to, subject, text }) })
}

/** Sent a fax to offices without mail. */
export async function fax(number: string, text: string): Promise<void> {
  const pages = text.match(/[\s\S]{1,2000}/g) ?? []
  for (const [i, page] of pages.entries()) await fetch(process.env.FAX_URL ?? 'http://fax:9000/', { method: 'POST', body: `${number}\n${i + 1}/${pages.length}\n${page}` })
}

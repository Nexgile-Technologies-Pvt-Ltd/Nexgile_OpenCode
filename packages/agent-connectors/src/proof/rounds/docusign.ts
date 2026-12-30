import type { Round } from '../round.ts'
import { always, has } from './help.ts'

/** A small PDF of one page with these words. */
function pdf(words: string): string {
  const text = `BT /F1 18 Tf 72 720 Td (${words}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let all = '%PDF-1.4\n'
  const places = objects.map((one, index) => { const at = all.length; all += `${index + 1} 0 obj\n${one}\nendobj\n`; return at })
  const table = all.length
  return `${all}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`
}

/** What was sent stays in the list for good, as "voided". Only somebody who signs can end the other two ways. */
export const docusign: Round = {
  asks: {
    signer: { title: { en: 'Your own mail address. DocuSign sends you two documents to sign, and the check takes them back', de: 'Ihre eigene Mail-Adresse. DocuSign schickt Ihnen zwei Dokumente zum Unterschreiben, und die Prüfung zieht sie zurück' }, example: 'mia@example.com', pattern: '^\\S+@\\S+$' },
  },
  back: {
    'send-for-signing': ({ envelope }) => ['void-envelope', { envelope, reason: 'Nexgile check' }],
    'send-template': ({ envelope }) => ['void-envelope', { envelope, reason: 'Nexgile check' }],
  },
  async run({ given, read, make, change, gone, start, choices, part, pick, name, file }) {
    const mail = given('signer')
    const sent = await make('send-for-signing', { files: [file('Nexgile check.pdf', 'application/pdf', pdf(name('a document')))], signers: [{ name: 'Nexgile check', mail }], subject: name('a document'), message: name('nothing to sign') })
    const { envelope } = sent
    await read('read-envelope', { envelope }, { has: { subject: name('a document') } })
    await read('load-documents', { envelope })
    await read('find-envelopes', { words: name('a document') }, { within: '2m', has: has('envelope', envelope) })
    await change('void-envelope', { envelope, reason: name('is over') })
    await gone(sent)
    await start('envelope-finished', { state: 'voided' }, { envelope }, { within: '2m' })
    await choices('template')
    await part(async () => {
      const { template } = pick(await read('find-templates', {}), always, 'a template')
      const { roles } = await read('read-template', { template })
      await make('send-template', { template, people: roles.map((one: any) => ({ role: one.role, name: 'Nexgile check', mail })), subject: name('a template') })
    })
  },
}

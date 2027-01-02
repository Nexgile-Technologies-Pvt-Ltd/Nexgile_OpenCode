import { describe, expect, test } from 'bun:test'
import { readsLikeProof, saysForSomebody } from '../index.ts'

const said = (text: string): string[] => saysForSomebody(text).map(({ start, end }) => text.slice(start, end).trim())
const inLetter = (sentence: string): string => `Hello,\n\n${sentence} The number is K-4711.\n\nKind regards\nBen Weber`

describe('a letter says that its writer speaks for somebody else', () => {
  test.each([
    'I am writing for my mother, she is 84.', "I'm writing to you today on behalf of my elderly father.", 'On behalf of Ms Lamont I would like to cancel the contract.', 'I am her son and look after her post.', 'I am the daughter of Mr Weber.', "As her carer I open her letters.",
    "My mother's contract ends in March.", 'Which invoices of my grandmother are still open?', "The account is in my husband's name.", 'We represent Ms Lamont.', 'On behalf of our client we ask you for a statement.', 'My father has asked me to write to you.', 'I have power of attorney for her.',
    'She cannot see well any more, so I look after her invoices.', "I handle my aunt's affairs.", 'I am contacting you for my neighbour, who has no computer.', "Please change my mother's address.", "I'm his wife.", 'My 79-year-old mother asked me to contact you.', 'I am calling on my wife’s behalf.', "My friend's invoice is wrong.",
    'Ich schreibe für meine Mutter, sie ist 84.', 'Ich schreibe Ihnen heute im Namen meiner Mutter.', 'Im Auftrag von Frau Lamont bitte ich um eine Auskunft.', 'Ich bin ihr Sohn und kümmere mich um ihre Post.', 'Ich bin die Tochter von Herrn Weber.', 'Als seine Betreuerin öffne ich seine Briefe.',
    'Der Vertrag meiner Mutter läuft im März aus.', 'Welche Rechnungen meiner Oma sind noch offen?', 'Der Vertrag läuft auf den Namen meiner Frau.', 'Wir vertreten Frau Lamont.', 'Unsere Mandantin hat den Vertrag widerrufen.', 'Mein Vater hat mich gebeten, Ihnen zu schreiben.', 'Ich habe eine Vollmacht.',
    'Ich möchte für meine Mutter den Vertrag kündigen.', 'Ich melde mich für meine Nachbarin, die keinen Computer hat.', 'Anbei die Vollmacht meiner Mutter.', 'Ich bin die Ehefrau von Herrn Weber.',
    "Je m'occupe de ses factures.", "J'écris pour ma mère, elle a 84 ans.", 'Je vous écris au nom de ma mère.', 'Je suis son fils.', 'Je suis la fille de Mme Lamont.', 'Le contrat de ma mère se termine en mars.', "J'ai une procuration.", 'Nous représentons Mme Lamont.', "Mon père m'a demandé de vous écrire.",
    'Le escribo en nombre de mi madre.', 'Escribo por mi padre, tiene 84 años.', 'Soy su hijo.', 'Soy la hija de la señora Lamont.', 'El contrato de mi madre termina en marzo.', 'Tengo un poder notarial.', 'Mi madre me ha pedido que les escriba.',
    'Scrivo per conto di mia madre.', 'Vi scrivo per mia madre, ha 84 anni.', 'Sono suo figlio.', 'Sono la figlia della signora Lamont.', 'Il contratto di mia madre scade a marzo.', 'Ho una delega.', 'Mia madre mi ha chiesto di scrivervi.',
    'Ik schrijf u namens mijn moeder.', 'Ik schrijf voor mijn moeder, zij is 84.', 'Ik ben haar zoon.', 'Ik ben de dochter van mevrouw Lamont.', 'Het contract van mijn moeder loopt af in maart.', 'Ik heb een volmacht.', 'Mijn moeder heeft mij gevraagd u te schrijven.',
    'Escrevo em nome da minha mãe.', 'Escrevo-lhes pela minha mãe, ela tem 84 anos.', 'Sou o filho dela.', 'Sou a filha da senhora Lamont.', 'O contrato da minha mãe termina em março.', 'Tenho uma procuração.', 'A minha mãe pediu-me para escrever.',
    'Piszę w imieniu mojej mamy.', 'Jestem jej synem.', 'Jestem córką pani Lamont.', 'Umowa mojej mamy kończy się w marcu.', 'Mam pełnomocnictwo.', 'Moja mama poprosiła mnie, żebym napisał.',
  ])('%s', (sentence) => expect(said(inLetter(sentence))).toEqual([sentence]))

  test.each([
    'I am writing because I bought a lamp for my mother.', 'I am looking for a present for my mother.', 'I am writing on behalf of our team.', 'I am writing for my company.', 'On behalf of Beta Ltd we order ten lamps.', "Please send it to my mother's address.", "I paid from my wife's account.",
    'My mother likes the lamp very much.', 'My wife and I have ordered two lamps.', "It is for my father's birthday.", 'I no longer represent Ms Lamont.', 'Our client is waiting for the delivery.', 'Ms Lamont from your team has helped me.', 'I spoke to Mr Weber yesterday.', 'My husband says that the lamp flickers.',
    'Could you ask the driver to ring at my neighbour?', 'My parcel is at my neighbour.', 'I am the owner of the house.', 'I write for a newspaper.', 'For my son I need a smaller lamp.', 'I am his biggest fan.', 'Do I need a power of attorney?', 'My partner broke the lamp.',
    'Ich schreibe Ihnen, weil ich eine Lampe für meine Mutter gekauft habe.', 'Ich suche ein Geschenk für meine Mutter.', 'Im Namen unseres Teams danke ich Ihnen.', 'Im Auftrag der Beta GmbH bestellen wir zehn Lampen.', 'Meine Mutter mag die Lampe sehr.', 'Bitte liefern Sie an die Adresse meiner Mutter.',
    'Ich habe vom Konto meiner Frau bezahlt.', 'Meine Frau und ich haben zwei Lampen bestellt.', 'Mein Paket liegt bei meiner Nachbarin.', 'Ich spreche für mich selbst.', 'Frau Lamont aus Ihrem Team hat mir geholfen.', 'Brauche ich eine Vollmacht?', 'Ich bin der Besitzer des Hauses.',
    "J'ai acheté une lampe pour ma mère.", 'Je vous écris au nom de notre équipe.', "J'ai payé avec la carte de ma femme.", 'He comprado una lámpara para mi madre.', 'Escribo en nombre de nuestra empresa.', 'Ho comprato una lampada per mia madre.', 'Scrivo per conto della nostra azienda.',
    'Ik heb een lamp voor mijn moeder gekocht.', 'Ik schrijf namens ons team.', 'Comprei um candeeiro para a minha mãe.', 'Escrevo em nome da nossa empresa.', 'Kupiłem lampę dla mojej mamy.', 'Piszę w imieniu naszej firmy.',
  ])('not: %s', (sentence) => expect(said(inLetter(sentence))).toEqual([]))
})

describe('what stands around it', () => {
  test('the sentence without the greeting in front of it, and each once', () => {
    expect(said('Dear Sir or Madam,\nI am writing for my mother.\nShe is 84. I am her son.')).toEqual(['I am writing for my mother.', 'I am her son.'])
  })
  test('what stands in an older letter below says nothing of this one', () => {
    expect(said('Here is my order.\n\nOn Mon, 14 Dec 2026 at 10:12, Ben Weber wrote:\n> I am writing for my mother.')).toEqual([])
  })
  test('who has died has an heir, and that is another letter', () => {
    expect(said('My mother died on 3 December. I am her son. Please end my mother’s contract.')).toEqual([])
    expect(said('Meine Mutter ist am 3. Dezember verstorben. Bitte beenden Sie den Vertrag meiner Mutter.')).toEqual([])
    expect(said('My father died last year. I am writing for my mother, who is alone now.')).toEqual(['I am writing for my mother, who is alone now.'])
  })
  test.each(['I am writing for my son, he is 8 years old.', 'I am writing for my daughter (12).', "My 7-year-old son's subscription does not work.", 'Ich schreibe für meinen Sohn, er ist 9 Jahre alt.', 'Ich schreibe für meine 7-jährige Tochter.'])('a child has its parents: %s', (sentence) => expect(said(inLetter(sentence))).toEqual([]))
  test.each(['I am writing for my son, he is 23 years old.', 'Ich schreibe für meinen Sohn (19).', "My 24-year-old daughter's contract is wrong."])('a grown-up child speaks for itself: %s', (sentence) => expect(said(inLetter(sentence))).toEqual([sentence]))
  test('a mother with a small child at her side', () => {
    expect(said('I am writing for my mother. My son is 8 and plays with the lamp.')).toEqual(['I am writing for my mother.'])
  })
  test('that they may, they write themselves', () => {
    const proof = (text: string): boolean[] => saysForSomebody(text).map(({ hasProof }) => hasProof)
    expect(proof('I am writing for my mother. I have power of attorney.')).toEqual([true, true])
    expect(proof('I am writing for my mother. Do you need a power of attorney?')).toEqual([false])
    expect(proof('I am writing for my mother. I do not have a power of attorney yet.')).toEqual([false])
    expect(proof('Ich schreibe für meine Mutter. Die Vollmacht liegt bei.')).toEqual([true, true])
    expect(proof('Ich schreibe für meine Mutter.')).toEqual([false])
  })
  test('a long letter and an empty one', () => {
    expect(said('')).toEqual([])
    const long = `${'The lamp is broken and the shop is closed today. '.repeat(4_000)}I am writing for my mother.`
    const began = performance.now()
    expect(said(long)).toEqual([])
    expect(performance.now() - began).toBeLessThan(6_000)
  })
})

describe('a paper that says so', () => {
  test.each(['LASTING POWER OF ATTORNEY\nI, Rosa Lamont, appoint my son Ben', 'Vorsorgevollmacht\nHiermit bevollmächtige ich', 'Betreuerausweis\nAmtsgericht Kiel', 'Procuration\nJe soussignée', 'Volmacht', 'Procura speciale', 'Pełnomocnictwo'])('%s', (paper) => expect(readsLikeProof(paper)).toBe(true))
  test.each(['Invoice INV-4711', 'Kaufbeleg', 'Dear Sir or Madam, my lamp is broken.'])('not: %s', (paper) => expect(readsLikeProof(paper)).toBe(false))
})

describe('a title needs a name behind it, in large and in small letters', () => {
  test.each([['Im Auftrag von Frau Lamont bitte ich um eine Auskunft.', 1], ['IM AUFTRAG VON FRAU LAMONT BITTE ICH UM EINE AUSKUNFT.', 1], ['im auftrag von frau Lamont bitte ich um eine auskunft.', 1], ['Im Auftrag von Frau bitte ich um eine Auskunft.', 0]])('%s', (sentence, many) =>
    expect(said(inLetter(sentence))).toHaveLength(many))
})

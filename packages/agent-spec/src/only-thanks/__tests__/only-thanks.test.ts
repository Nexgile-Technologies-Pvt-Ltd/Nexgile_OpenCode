import { describe, expect, test } from 'bun:test'
import { asksSomething, saysOnlyThanks } from '../index.ts'

const ONLY = [
  'Thanks!', 'thank you', 'Thx', 'Thank you so much!!!', 'Many thanks for the quick reply.', 'THANK YOU', 'Thanks a lot, Anna!', 'Thank you Anna', 'Thank you very much for your help, Mr. Smith.', 'Thank you Ms Meyer for your kind help!',
  'Hi Tom,\n\nthank you for the quick response.\n\nBest regards\nAnna Miller', 'Hello,\nThanks for letting me know.\nHave a nice day!\n\nKind regards,\nAnna Miller\nHead of Purchasing\nExample Ltd.\n12 Mill Road, Leeds\nTel. +44 113 496 0000\nwww.example.test',
  'Dear Ms Meyer,\n\nMany thanks for your support and patience.\n\nYours sincerely\nA. Miller', 'Hi Anna thanks for your help', 'Thank you 🙏😊', 'Thanks :)', 'Much appreciated!', 'We really appreciate your help. Thank you!', 'Thanks!\n\nSent from my iPhone', 'Thank you. Have a great weekend!',
  'Thanks!\n--\nAnna Miller | Example Ltd. | anything at all stands here, also this: cancel',
  'Thanks.\nAnna\n\nThis e-mail and its attachments are confidential and intended solely for the person to whom they are addressed. If it is not for you, tell us.',
  'Danke!', 'Vielen Dank', 'vielen lieben dank!!', 'Herzlichen Dank für die schnelle Antwort!', 'Danke, Frau Meyer.', 'Hallo Frau Meyer,\n\nvielen Dank für Ihre schnelle Hilfe.\n\nMit freundlichen Grüßen\nAnna Müller', 'Danke schön und einen schönen Tag noch!',
  'Sehr geehrte Damen und Herren,\n\nherzlichen Dank für die rasche Bearbeitung.\n\nFreundliche Grüße\ni.A. Anna Müller\nEinkauf\nBeispiel GmbH & Co. KG\nHafenweg 4, 20457 Hamburg\nTelefon: 040 123456-0\nAmtsgericht Hamburg HRB 12345', 'Ich bedanke mich herzlich.', 'Danke euch allen!', 'Danke Frau Dr. Meyer für die Auskunft', 'Thanks and have a nice weekend',
  'Danke, und schönes Wochenende', 'Liebes Team,\nvielen Dank für alles!\nLG Anna', 'Vielen Dank.\nMfG\nMüller', 'danke fuer die hilfe\nviele gruesse\nAnna',
  'Merci !', 'Merci beaucoup pour votre réponse rapide.', 'Bonjour Madame Martin,\nje vous remercie pour votre aide.\nBonne journée\nCordialement\nAnne Dupont', 'Un grand merci à toute l’équipe !', 'Merci pour tout, bonne soirée.',
  'Gracias', '¡Muchas gracias por su ayuda!', 'Hola Ana,\nmil gracias por la rápida respuesta.\nUn saludo\nPedro', 'Muchísimas gracias. ¡Que tenga un buen día!',
  'Grazie mille!', 'Gentile Signora Rossi,\nla ringrazio per la risposta.\nCordiali saluti\nMario Bianchi', 'Grazie a tutti, buona giornata',
  'Bedankt!', 'Hartelijk dank voor uw snelle reactie.\n\nMet vriendelijke groet,\nJan de Vries', 'Dank je wel, fijn weekend!', 'Obrigado!', 'Muito obrigada pela ajuda.\nAbraços\nAna', 'Dziękuję bardzo!', 'Dzień dobry,\nserdecznie dziękuję za pomoc.\nPozdrawiam\nAnna Nowak',
]
const MORE = [
  '', '   ', '🙏', 'Hello', 'Best regards\nAnna', 'Have a nice day!', 'Yes', 'Ok thanks', 'Yes, thank you.', 'No, thank you', 'No thanks', 'Perfect, thank you!', 'Thanks, but the lamp is still dark.', 'Thank you. When does it come?', 'Thanks!\nThe lamp is broken again', 'Thanks in advance', 'Thank you in advance for your help',
  'Thanks for calling me back tomorrow', 'Thanks! PS: my address is new', 'Thanks!\nP.S. The lamp is broken', 'Thank you, please cancel it', 'Thanks, Cancel', 'Thanks.\nCancel', 'THANKS BUT THE LAMP IS BROKEN', 'THANKS BUT BROKEN', 'Thank you 👍', 'Thanks ✅', 'Thank you for the 90 euros', 'Thanks, 4711', 'Thank you for nothing',
  'I wanted to say thanks but nobody has answered me', 'Thanks. Broken.', 'Thanks for your help. The refund has not come.', 'Thank you for your help!\nBest regards\nAnna\nthe parcel did not come yet', 'Thanks https://example.test/form', 'Thank you for the refund, it was too much',
  'Danke, aber die Lampe ist noch dunkel.', 'Danke im Voraus', 'Vielen Dank im Voraus für Ihre Hilfe!', 'Danke für Rückruf', 'Danke für einen Rückruf', 'Danke, Storno', 'Danke!\nStorno bitte', 'Ja, danke', 'Nein danke', 'Passt, danke', 'Vielen Dank, wann kommt es?', 'Hallo Lampe kaputt danke', 'Lampe defekt\nDanke', 'Danke für nichts', 'Vielen Dank. Leider fehlt noch der Stecker.',
  'Vielen Dank für Ihre Hilfe.\nMit freundlichen Grüßen\nAnna\nBitte stornieren Sie den Rest.', 'Danke für Ihr Verständnis, dass wir nicht zahlen', 'Merci de me rappeler', 'Merci d’avance', 'Merci, mais la lampe ne marche pas', 'Gracias de antemano', 'Gracias, pero sigue rota', 'Grazie in anticipo', 'Grazie, ma non funziona', 'Alvast bedankt', 'Bedankt, maar hij is nog stuk', 'Desde já agradeço', 'Z góry dziękuję',
  `Thanks!\n${'Anna\n'.repeat(800)}`,
]

describe('a letter with nothing but thanks', () => {
  test.each(ONLY)('%p', (text) => expect(saysOnlyThanks(text)).toBe(true))
})
describe('a letter like any other', () => {
  test.each(MORE)('%p', (text) => expect(saysOnlyThanks(text)).toBe(false))
})

describe('the letter before', () => {
  test.each(['Shall we send a new one?', 'We have two dates.\nDoes Tuesday suit you?\n\nBest regards\nAnna', 'Möchten Sie die Lampe behalten? Mit freundlichen Grüßen', '¿Lo quiere de vuelta?', 'Do you have the number of your order, so that we can help you with your question faster today?'])('asks: %p', (text) => expect(asksSomething(text)).toBe(true))
  test.each(['Your parcel comes on Tuesday.', 'Questions?', 'Your money is on its way.\n\nDo you have any questions? Write to us.', 'Noch Fragen? Rufen Sie uns an.', 'Haben Sie weitere Fragen?', 'See https://example.test/?a=b for more.', '???', 'Vous avez des questions ? Aide'])('asks nothing: %p', (text) => expect(asksSomething(text)).toBe(false))
})

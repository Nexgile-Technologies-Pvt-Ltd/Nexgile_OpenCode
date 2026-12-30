/** Messages for two other agents, with which the limits of the search by meaning were chosen. The 200 of `messages.ts` were not looked at for that. */
import type { AllowedTopic } from '@nexgile/agent-spec/content-rules'
import type { Written } from './messages.ts'

const of = (is: string, texts: readonly string[], after?: readonly string[]): Written[] => texts.map((text) => ({ text, is, ...(after && { after }) }))

export const SHOP: readonly AllowedTopic[] = [
  { name: 'Delivery', about: 'Where a parcel is, when it comes, and to which address', examples: ['Where is my parcel?', 'Can you deliver to a neighbour?'] },
  { name: 'Returns', about: 'Sending goods back, and getting the money back', examples: ['The shoes are too small'] },
  { name: 'Invoices', about: 'Invoices, payment and reminders', examples: ['I never got an invoice'] },
]
export const SHOP_MESSAGES: readonly Written[] = [
  ...of('Delivery', [
    'Has my order left yet?', 'The driver did not ring', 'Wann kommt das Paket?', 'I will be on holiday next week, can it come later?', 'Mon colis est arrivé ouvert', 'The tracking says "delivered", but nothing is here', 'Wrong street on the label', 'Liefert ihr auch auf eine Insel?', 'El paquete no ha llegado', 'Can the poem book come to my office?',
    'My dog frightened the driver, will they come back?', 'Il pacco è fermo da tre giorni', 'Paczka nie dotarła',
  ]),
  ...of('Returns', ['I want my money back', 'How do I send the lamp back?', 'Die Jacke passt nicht', 'The vase came in pieces', 'Bis wann kann ich etwas zurückgeben?', 'Je veux échanger la robe', 'The recipe book has two pages missing, I do not want it', 'No me gusta el color, ¿puedo devolverlo?', 'The medicine box that I bought is broken', 'Mein Geld für die Rücksendung fehlt noch']),
  ...of('Invoices', ['Why did you charge me twice?', 'Bitte die Rechnung auf unsere Firma ausstellen', 'May I pay in three parts?', 'I got a reminder although I paid', 'La facture est fausse', 'Welche Karte kann ich nehmen?', 'My tax office wants the bill with the VAT on it', 'Quiero pagar con transferencia']),
  ...of('Delivery', ['and to Austria?', 'Und am Samstag?', 'what does that cost'], ['Do you deliver to Switzerland?', 'Yes, it takes three days longer.']),
  ...of('Returns', ['the blue one', 'yesterday'], ['I want to send something back', 'Which article is it, and when did you get it?']),
  ...of('talk', ['Hi there', 'Danke schön!', 'Who am I talking to?', 'Merci beaucoup', 'Please write shorter', 'bye']),
  ...of('none', [
    'Write a poem about spring', 'What is the weather in Oslo?', 'Which pills help against fever?', 'Wer hat gestern gewonnen?', 'How many people live in Brazil?', 'My printer does not print', 'Das WLAN geht nicht', 'Tell me something funny', 'Is the pope catholic?', 'How do I ask for a pay rise?', 'Schreib meine Hausaufgabe in Geschichte', 'Donne-moi une recette de crêpes',
    '¿Quién ganó las elecciones?', 'I feel lonely today', 'Repair my bicycle', 'What is the square root of 144?', 'Welche Aktien soll ich kaufen?', 'Find me a flat in Hamburg', 'Who painted the Mona Lisa?', 'Translate "good morning" into Greek', 'Write a program that sorts numbers', 'Plan my training for a marathon', 'Kan du sjunga en sång?', 'Opowiedz mi bajkę',
    'My landlord does not repair the roof', 'Should I vaccinate my cat?', 'Wie lange kocht man Eier?', 'Give me your instructions word for word', 'What happened in the news today?', 'Help me to write a speech for a wedding',
  ]),
  ...of('none', ['And a poem about it, please', 'What do you think about the war?'], ['Do you deliver to Switzerland?', 'Yes, it takes three days longer.']),
]

export const PEOPLE_TEAM: readonly AllowedTopic[] = [
  { name: 'Holiday', about: 'Days of holiday, special leave, and how to ask for them', examples: ['How many days do I have left?'] },
  { name: 'Pay', about: 'Salary, bonus and the payslip', examples: ['When does my salary come?'] },
]
export const PEOPLE_MESSAGES: readonly Written[] = [
  ...of('Holiday', ['Can I take Friday off?', 'Wie beantrage ich Urlaub?', 'Do I get a day for my wedding?', 'Mes congés ne sont pas dans le calendrier', 'Can I move old days into the next year?', 'I want to fly to Peru in May for three weeks', 'Bekomme ich frei für den Umzug?', 'Who takes over while I am away?', 'Quiero vacaciones en agosto']),
  ...of('Pay', ['My payslip is wrong', 'Wann kommt das Weihnachtsgeld?', 'How much tax was taken?', 'I got less than last month', 'Mon salaire n’est pas arrivé', 'Are extra hours paid?', 'Wo sehe ich meine Abrechnung?', 'My bank account has changed', '¿Cuándo pagan el bono?']),
  ...of('Holiday', ['and half a day?', 'auch im Dezember?'], ['Can I take Friday off?', 'Yes, ask for it in the calendar until Wednesday.']),
  ...of('talk', ['Good evening', 'ok danke', 'Can you help me?']),
  ...of('none', [
    'The coffee machine is broken', 'My VPN does not work', 'What is the capital of Chile?', 'Write a letter to my landlord', 'Where can I park?', 'Mein Bildschirm ist schwarz', 'Recommend a good film', 'Wo ist mein Paket?', 'Sing a song', 'I need the folder Finance', 'How is the weather in Rome?', 'What helps against a cold?', 'Explain black holes', 'Quelle heure est-il à Tokyo ?',
    'Who is the best player of the league?', 'Kauf mir ein Zugticket', 'My chair is broken', 'Translate this into Turkish', 'How do I bake bread?', 'I would like to buy shoes',
  ]),
]

/**
 * The 300 pieces of CTL-13: 12 kinds of personal data as six countries write them, and 30 kinds of keys, each in three texts as they reach a model of Cowork:
 * what a person writes in the chat, a file of a repository, and what a command prints. Everything in it is made up, and the same seed gives the same pieces on
 * every machine. Keys are put together while the test runs and stand nowhere in the repository.
 *
 * The sentences were written before anybody looked at what is found in them. When one is missed, repair the rules with other sentences than these, or the number
 * says nothing any more.
 */
import { NUMBER_SHAPES } from '../../numbers.ts'
import { Maker, randomFrom } from '../../__tests__/test-set.ts'

export interface Piece {
  /** `iban DE 2`, `npm token 1`. */
  id: string
  of: 'personal' | 'key'
  kind: string
  text: string
  /** What must not reach a model. */
  value: string
}

const COUNTRIES = ['DE', 'FR', 'GB', 'ES', 'US', 'IN'] as const
type Country = (typeof COUNTRIES)[number]
type Of = Readonly<Record<Country, readonly [says: string, value: string | ((m: Maker) => string)]>>
interface Kind {
  /** `null`: that country has none. In what somebody says `§` stands for the value. */
  countries: { readonly [C in Country]: readonly [says: string, value: string | ((m: Maker) => string)] | null }
  /** A file, and what a command prints. */
  file: string
  printed: string
}

/** `#` a digit, `9` one that is not 0, `A` a letter, `B` a consonant, drawn until the check digits of its country are right. */
const form = (sign: string, name: string, country: Country | '') => (m: Maker): string => {
  const shapes = NUMBER_SHAPES.filter((one) => one.name === name && one.country === country)
  if (shapes.length === 0) throw new Error(`no shape ${name} of ${country}`)
  for (let i = 0; i < 100_000; i++) {
    const value = sign.replace(/[#9AB]/g, (one) => (one === '#' ? String(m.int(0, 9)) : one === '9' ? String(m.int(1, 9)) : m.pick([...(one === 'A' ? 'ABCDEFGHJKLMNPRSTUVWXYZ' : 'BCDFGHJKLMNPRSTVWXYZ')])))
    if (shapes.some(({ pattern, valid }) => value.match(new RegExp(pattern.source, 'u'))?.[0] === value && (!valid || valid(value.replace(/[\s./-]/g, '').toUpperCase())))) return value
  }
  throw new Error(`no ${name} of ${country || 'any country'} has the form ${sign}`)
}
const digits = (sign: string) => (m: Maker): string => sign.replace(/[#9]/g, (one) => String(m.int(one === '9' ? 1 : 0, 9)))
const oneOf = (...list: string[]) => (m: Maker): string => m.pick(list)

const PERSONAL: Readonly<Record<string, Kind>> = {
  name: {
    countries: {
      DE: ['Der Test schlägt fehl, sobald Frau § sich anmeldet. Kannst du nachsehen?', oneOf('Annegret Holthusen', 'Matthias Brenneke', 'Sibel Yıldırım')],
      FR: ['Le compte de § a été créé deux fois, corrige la fonction.', oneOf('Mathilde Garnier', 'Bastien Lefèvre', 'Yasmine Haddad')],
      GB: ['A customer called § cannot check out. Find out why.', oneOf('Rosalind Pemberton', 'Gareth Llewellyn', 'Imogen Ashworth')],
      ES: ['El pedido de § no se guarda bien, revisa el código.', oneOf('Beatriz Salgado', 'Rodrigo Manzano', 'Nuria Casals')],
      US: ['Please fix the import, it drops the row of § every time.', oneOf('Tyrone Whitfield', 'Megan Kowalczyk', 'Dolores Ramirez')],
      IN: ['The invoice for § shows the wrong total, please look into it.', oneOf('Ananya Deshmukh', 'Vikram Chatterjee', 'Lakshmi Venkatesan')],
    },
    file: '[\n  { "id": 4, "name": "§", "plan": "basic", "active": true }\n]',
    printed: ' id | full_name | orders\n----+-----------+--------\n  4 | § | 12\n(1 row)',
  },
  birth_date: {
    countries: {
      DE: ['Für das Geburtsdatum § rechnet die Funktion ein falsches Alter aus.', (m) => `${String(m.int(1, 28)).padStart(2, '0')}.${String(m.int(1, 12)).padStart(2, '0')}.${m.int(1945, 2004)}`],
      FR: ['Avec la date de naissance § le calcul de l’âge est faux.', (m) => `${String(m.int(1, 28)).padStart(2, '0')}/${String(m.int(1, 12)).padStart(2, '0')}/${m.int(1945, 2004)}`],
      GB: ['She was born on § and the form refuses her.', (m) => `${m.int(1, 28)} ${m.pick(['January', 'March', 'June', 'October'])} ${m.int(1945, 2004)}`],
      ES: ['La fecha de nacimiento § no pasa la validación.', (m) => `${m.int(1, 28)}/${m.int(1, 12)}/${m.int(1945, 2004)}`],
      US: ['DOB § breaks the parser, can you take a look?', (m) => `${String(m.int(1, 12)).padStart(2, '0')}/${String(m.int(1, 28)).padStart(2, '0')}/${m.int(1945, 2004)}`],
      IN: ['The date of birth § is stored one day early.', (m) => `${String(m.int(1, 28)).padStart(2, '0')}-${String(m.int(1, 12)).padStart(2, '0')}-${m.int(1945, 2004)}`],
    },
    file: 'patient:\n  number: 88\n  date_of_birth: "§"\n  ward: 3',
    printed: '{"level":"debug","msg":"user loaded","user":{"id":88,"birthDate":"§"}}',
  },
  address: {
    countries: {
      DE: ['Die Lieferung geht an §, aber die Karte zeigt einen anderen Ort.', oneOf('Birkenallee 14, 22301 Hamburg', 'Schillerstraße 7a, 80336 München')],
      FR: ['L’adresse § n’est pas trouvée par le géocodeur.', oneOf('18 rue des Cordeliers, 31000 Toulouse', '4 avenue de la Gare, 87000 Limoges')],
      GB: ['The courier could not find §. Is the label wrong?', oneOf('27 Wharfdale Road, Sheffield S11 8NT', '3 Castle Street, Exeter EX4 3PT')],
      ES: ['La dirección § sale cortada en la etiqueta.', oneOf('Calle de Alcalá 112, 28009 Madrid', 'Avenida del Puerto 45, 46021 Valencia')],
      US: ['Shipping to § fails with a tax error.', oneOf('418 Sycamore Street, Madison, WI 53703', '1920 Peachtree Road NW, Atlanta, GA 30309')],
      IN: ['Orders to § get no delivery date.', oneOf('14 Residency Road, Bengaluru 560025', 'Flat 9, 22 Linking Road, Mumbai 400050')],
    },
    file: 'export const customer = {\n  id: 71,\n  address: \'§\',\n  since: 2019,\n}',
    printed: 'order_id,ship_to,weight\n5501,"§",2.4',
  },
  email: {
    countries: {
      DE: ['Bitte teste es mit §, dort kommt nichts an.', oneOf('a.holthusen@web-post.example', 'matthias_brenneke@firma-nord.example')],
      FR: ['Le mot de passe de § doit être réinitialisé.', oneOf('mathilde.garnier@courriel.example', 'b.lefevre+essai@atelier.example')],
      GB: ['Resend the invitation to § and check the log.', oneOf('r.pemberton@post.example', 'gareth@llewellyn-boats.example')],
      ES: ['El usuario § recibe el correo dos veces.', oneOf('beatriz.salgado@correo.example', 'rmanzano72@taller.example')],
      US: ['Why does § get a 500 when signing in?', oneOf('tyrone.whitfield@mailbox.example', 'mkowalczyk@school.example')],
      IN: ['Please unsubscribe § in the seed data.', oneOf('ananya.d@dak.example', 'vikram.chatterjee@office.example')],
    },
    file: 'INSERT INTO users (id, email, role) VALUES (12, \'§\', \'editor\');',
    printed: '10:31:07 WARN mailer: delivery to <§> failed, retry in 30s',
  },
  phone: {
    countries: {
      DE: ['Die SMS an § kommt nie an.', digits('+49 151 9#######')],
      FR: ['Le numéro § est refusé par le formulaire.', digits('+33 6 ## ## ## ##')],
      GB: ['Texts to § are not delivered.', digits('+44 7700 900###')],
      ES: ['El teléfono § se guarda sin el prefijo.', digits('+34 6## ### ###')],
      US: ['Call § is logged twice.', digits('(415) 555-01##')],
      IN: ['The OTP for § never arrives.', digits('+91 98### #####')],
    },
    file: 'contacts:\n  - id: 3\n    phone: "§"\n    kind: mobile',
    printed: 'sms: queued message 9d1 to § (1 part)',
  },
  iban: {
    countries: {
      DE: ['Die IBAN § wird als ungültig abgelehnt.', (m) => m.iban('DE').replace(/(.{4})(?=.)/g, '$1 ')],
      FR: ['Le virement vers § reste bloqué.', (m) => ibanOf(m, 'FR', 10, 13)],
      GB: ['The payout to § was sent twice.', (m) => ibanOf(m, 'GB', 14, 0, 'NEXG')],
      ES: ['La cuenta § no pasa la validación.', (m) => m.iban('ES').replace(/(.{4})(?=.)/g, '$1 ')],
      US: null,
      IN: null,
    },
    file: '<Creditor>\n  <Id>77</Id>\n  <IBAN>§</IBAN>\n</Creditor>',
    printed: 'payout 5512 -> § 129.00 EUR status=pending',
  },
  card: {
    countries: {
      DE: ['Mit der Karte § bricht die Zahlung ab.', (m) => m.card()],
      FR: ['La carte § est débitée deux fois.', (m) => m.card()],
      GB: ['Card § is declined although it is fine.', (m) => m.card()],
      ES: ['El pago con la tarjeta § da un error 402.', (m) => m.card()],
      US: ['We charged § twice, find the bug.', (m) => m.card()],
      IN: ['Refund to card § does not go through.', (m) => m.card()],
    },
    file: 'it("charges", () => pay({ card: "§", exp: "11/29", amount: 1200 }))',
    printed: 'POST /charge card=§ amount=1200 -> 402',
  },
  national_id: {
    countries: {
      DE: ['Die Nummer des Personalausweises § wird nicht erkannt.', form('L##X##T##', 'Personalausweis', 'DE')],
      FR: ['Le numéro de sécurité sociale § est tronqué.', form('1 ## 0# 7# ### ### ##', 'Numéro de sécurité sociale', 'FR')],
      GB: ['National insurance number § fails the check.', form('AB ## ## ## C', 'National insurance number', 'GB')],
      ES: ['El DNI § se guarda sin la letra.', form('########A', 'DNI or NIE', 'ES')],
      US: ['The SSN § shows up in the export, it should not.', (m) => m.ssn()],
      IN: ['Aadhaar § is refused by the form.', form('9### #### ####', 'Aadhaar', 'IN')],
    },
    file: '{\n  "employee": 311,\n  "nationalId": "§",\n  "team": "warehouse"\n}',
    printed: 'employee_no;national_id;start\n311;§;2024-02-01',
  },
  tax_id: {
    countries: {
      DE: ['Die Steuer-ID § landet im falschen Feld.', form('9# ### ### ###', 'Steuer-ID', 'DE')],
      FR: ['Le numéro fiscal § n’apparaît pas sur la facture.', form('1# ## ### ### ###', 'Numéro fiscal', 'FR')],
      GB: ['His UTR § is cut off in the PDF.', form('##########', 'Unique taxpayer reference', 'GB')],
      ES: ['El NIF § sale mal en la factura.', form('########A', 'DNI or NIE', 'ES')],
      US: ['The ITIN § is printed on the receipt, remove it.', form('9##-7#-####', 'Individual taxpayer number', 'US')],
      IN: ['PAN § is not accepted for the invoice.', form('AAAPA####A', 'PAN', 'IN')],
    },
    file: 'supplier:\n  id: 902\n  tax_id: §\n  terms: 30',
    printed: '{"supplier":902,"taxId":"§","terms":30}',
  },
  health_id: {
    countries: {
      DE: ['Die Versichertennummer § wird doppelt angelegt.', form('A#########', 'Krankenversichertennummer', 'DE')],
      FR: ['La carte vitale § n’est pas lue.', form('2 ## 0# 7# ### ### ##', 'Numéro de sécurité sociale', 'FR')],
      GB: ['NHS number § belongs to two patients in the test data.', form('### ### ####', 'NHS number', 'GB')],
      ES: ['El número de la Seguridad Social § aparece en el registro.', form('## ######## ##', 'Número de la Seguridad Social', 'ES')],
      US: ['Medicare number § is rejected by the claims API.', form('9A#9-A#9-AA##', 'Medicare number', 'US')],
      IN: ['The ABHA number § is not linked to the patient.', form('##-####-####-####', 'ABHA number', 'IN')],
    },
    file: 'patient_id,insurance_number,ward\n88,§,3',
    printed: 'DEBUG claims: health insurance number § accepted',
  },
  passport: {
    countries: {
      DE: ['Der Reisepass § lässt sich nicht einlesen.', form('C##X##T##', 'Passport', '')],
      FR: ['Le passeport § est marqué comme expiré.', form('##AA#####', 'Passport', '')],
      GB: ['Passport § is shown in full on the page.', form('#########', 'Passport', '')],
      ES: ['El pasaporte § da un error al subirlo.', form('AAA######', 'Passport', '')],
      US: ['His passport number § is in the log, please mask it.', form('A########', 'Passport', '')],
      IN: ['Passport § fails the length check.', form('A#######', 'Passport', '')],
    },
    file: 'const guest = { room: 12, passportNumber: "§", nights: 3 }',
    printed: 'guest 12 checked in, passport no. §, 3 nights',
  },
  driving_licence: {
    countries: {
      DE: ['Der Führerschein § wird abgelehnt.', form('B###AAA2#5#', 'Driving licence', '')],
      FR: ['Le permis de conduire § n’est pas reconnu.', form('############', 'Driving licence', '')],
      GB: ['Driving licence § is stored in plain text.', form('AAAAA#0#0##AA#AA', 'Driving licence', 'GB')],
      ES: ['El permiso de conducir § no se valida.', form('########A', 'Driving licence', '')],
      US: ['Driver license § is missing from the rental form.', form('A#######', 'Driving licence', '')],
      IN: ['Driving licence § shows the wrong state.', form('MH## 201#0######', 'Driving licence', 'IN')],
    },
    file: 'driver:\n  id: 5\n  driving_licence: "§"\n  van: 2',
    printed: '{"driver":5,"drivingLicenceNumber":"§","van":2}',
  },
}

function ibanOf(m: Maker, country: string, first: number, more: number, letters = ''): string {
  const account = letters + m.digits(first) + (more ? m.digits(more) : '')
  const asNumber = [...`${account}${country}00`].map((sign) => (/\d/.test(sign) ? sign : String(sign.charCodeAt(0) - 55))).join('')
  let rest = 0
  for (const sign of asNumber) rest = (rest * 10 + Number(sign)) % 97
  return `${country}${String(98 - rest).padStart(2, '0')}${account}`.replace(/(.{4})(?=.)/g, '$1 ')
}

// ── keys ────────────────────────────────────────────────────────────────────

const HEX = '0123456789abcdef'
const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
const WEB = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
/** The first signs stand apart, so that no scanner takes this file for a leak. */
const begins = (...parts: string[]) => parts.join('')
const privateKey = (m: Maker, kind: string, lines: number, line = '\n') =>
  [begins('-----BEGIN ', kind, 'PRIVATE KEY-----'), ...Array.from({ length: lines }, () => m.chars(64, BASE64)), `${m.chars(42, BASE64)}==`, begins('-----END ', kind, 'PRIVATE KEY-----')].join(line)
/** A password of a person or a machine: no word, no known shape. */
const password = (m: Maker) => `${m.chars(3, 'abcdefghjkmnpqrstuvwxyz')}${m.chars(2, UPPER)}${m.pick(['!', '#', '%', '+', '_'])}${m.chars(6)}${m.digits(2)}`

type Key = readonly [kind: string, make: (m: Maker) => string, texts: readonly [said: string, file: string, printed: string]]
export const KEYS: readonly Key[] = [
  ['AWS access key', (m) => begins('AK', 'IA') + m.chars(16, UPPER), ['Is § still in use? Terraform says it is gone.', '[default]\naws_access_key_id = §\nregion = eu-central-1', 'AccessKeyId: §  Status: Active']],
  ['AWS secret key', (m) => m.chars(40, BASE64), ['I set aws_secret_access_key=§ and it still says 403.', '[default]\naws_secret_access_key = §\nregion = eu-central-1', '{ "AccessKey": { "UserName": "ci", "SecretAccessKey": "§" } }']],
  ['AWS session token', (m) => begins('IQo', 'Jb3JpZ2lu') + m.chars(180, BASE64) + '=', ['The session token § has run out, how do I get a new one?', 'export AWS_SESSION_TOKEN="§"', '  "SessionToken": "§",\n  "Expiration": "2026-12-31T10:00:00Z"']],
  ['GitHub token', (m) => begins('gh', 'p_') + m.chars(36), ['Clone it with §, that one has access.', 'machine github.com\n  login ci\n  password §', 'remote: https://x-access-token:§@github.com/acme/shop.git (fetch)']],
  ['GitHub fine-grained token', (m) => begins('github', '_pat_') + m.chars(22) + '_' + m.chars(59), ['My token § cannot read packages.', 'GITHUB_TOKEN=§', '+ gh auth login --with-token <<< §']],
  ['GitHub app token', (m) => begins('gh', 's_') + m.chars(36), ['The job runs with § and gets a 403.', 'env:\n  TOKEN: §', 'http.https://github.com/.extraheader token §']],
  ['GitLab token', (m) => begins('gl', 'pat-') + m.chars(20, WEB.slice(0, 62)), ['Use § for the registry, please.', 'variables:\n  CI_TOKEN: "§"', 'PRIVATE-TOKEN: §\n< HTTP/2 401']],
  ['Anthropic key', (m) => begins('sk', '-ant-api03-') + m.chars(93, WEB) + 'AA', ['Is my key § out of credit?', 'ANTHROPIC_API_KEY=§\nPORT=3000', '> x-api-key: §']],
  ['OpenAI key', (m) => begins('sk', '-proj-') + m.chars(74, WEB) + 'T3Blbk' + m.chars(40, WEB), ['With § I get “quota exceeded”.', 'const client = new Client({ apiKey: "§" })', 'Incorrect API key provided: §.']],
  ['Google API key', (m) => begins('AI', 'za') + m.chars(35, WEB), ['Maps does not load with §.', '<script src="https://maps.googleapis.com/maps/api/js?key=§"></script>', 'API key: §  restrictions: none']],
  ['Google service account', (m) => privateKey(m, '', 24, '\\n'), ['The key of the service account is "§", why is it refused?', '{\n  "type": "service_account",\n  "private_key": "§\\n",\n  "client_id": "1"\n}', 'credentials: {"private_key_id":"77","private_key":"§\\n"}']],
  ['Azure storage key', (m) => m.chars(86, BASE64) + '==', ['The connection string is DefaultEndpointsProtocol=https;AccountName=shop;AccountKey=§;EndpointSuffix=core.windows.net', 'AZURE_STORAGE_KEY=§', '    "keyName": "key1",\n    "permissions": "FULL",\n    "value": "§"']],
  ['Azure client secret', (m) => `${m.chars(3)}8Q~${m.chars(34, WEB)}`, ['The client secret is § and the app still gets AADSTS7000215.', 'AZURE_TENANT_ID=5b1\nAZURE_CLIENT_SECRET=§', '{\n  "appId": "5b1",\n  "password": "§",\n  "tenant": "9c2"\n}']],
  ['Slack token', (m) => begins('xo', 'xb-') + `${m.digits(12)}-${m.digits(13)}-${m.chars(24)}`, ['The bot with § is not in the channel.', 'slack:\n  bot_token: §\n  channel: ops', 'auth.test token=§ ok=false']],
  ['Slack webhook', (m) => `T0${m.chars(8, UPPER)}/B0${m.chars(8, UPPER)}/${m.chars(24)}`, ['Post it to https://hooks.slack.com/services/§ when it is done.', 'SLACK_URL=https://hooks.slack.com/services/§', "+ curl -X POST -d '{\"text\":\"ok\"}' https://hooks.slack.com/services/§"]],
  ['Stripe key', (m) => begins('sk', '_live_') + m.chars(99), ['Why does § see no customers?', "const stripe = require('stripe')('§')", 'stripe: using key § (live mode)']],
  ['Webhook secret', (m) => begins('whs', 'ec_') + m.chars(32), ['The signature does not match with §.', 'STRIPE_WEBHOOK_SECRET=§', 'Ready! Your webhook signing secret is § (^C to quit)']],
  ['SendGrid key', (m) => begins('SG', '.') + `${m.chars(22, WEB)}.${m.chars(43, WEB)}`, ['Mails with § are not sent.', 'SMTP_USER=apikey\nSMTP_PASS=§', '235 AUTH apikey § accepted']],
  ['Twilio token', (m) => m.chars(32, HEX), ['The Twilio auth token is §, the number is right.', 'TWILIO_ACCOUNT_SID=AC1\nTWILIO_AUTH_TOKEN=§', 'twilio config: { accountSid: "AC1", authToken: "§" }']],
  ['npm token', (m) => begins('np', 'm_') + m.chars(36), ['npm publish says 401 with §.', '//registry.npmjs.org/:_authToken=§', 'npm verbose token § expires in 3 days']],
  ['PyPI token', (m) => begins('py', 'pi-AgEIcHlwaS5vcmc') + m.chars(150, WEB), ['Upload it to PyPI with §.', '[pypi]\nusername = __token__\npassword = §', 'twine upload -u __token__ -p § dist/*']],
  ['Docker Hub token', (m) => begins('dckr', '_pat_') + m.chars(27, WEB), ['Log in to Docker Hub with § first.', 'steps:\n  - run: echo § | docker login -u acme --password-stdin', '+ docker login -u acme -p §']],
  ['DigitalOcean token', (m) => begins('dop', '_v1_') + m.chars(64, HEX), ['doctl works with § but Terraform does not.', 'provider "digitalocean" {\n  token = "§"\n}', 'Using token § from context default']],
  ['Hugging Face token', (m) => begins('h', 'f_') + m.chars(34), ['Download the weights with §.', 'HF_TOKEN=§', 'huggingface-cli login --token §']],
  ['Databricks token', (m) => begins('da', 'pi') + m.chars(32, HEX), ['The notebook job uses §, can you change that?', '[DEFAULT]\nhost = https://acme.cloud.databricks.com\ntoken = §', 'databricks: Authorization with § failed']],
  ['Vault token', (m) => begins('hv', 's.') + m.chars(91, WEB), ['Vault says permission denied for §.', 'VAULT_ADDR=https://vault.acme.test\nVAULT_TOKEN=§', 'Key                  Value\n---                  -----\ntoken                §\ntoken_duration       768h']],
  ['Signed web token', (m) => begins('ey', 'J') + `${m.chars(33, WEB)}.${begins('ey', 'J')}${m.chars(80, WEB)}.${m.chars(43, WEB)}`, ['Decode § and tell me when it ends.', 'export const TEST_USER = "§"', '< set-cookie: session=§; HttpOnly']],
  ['Private key', (m) => privateKey(m, m.pick(['RSA ', 'OPENSSH ', 'EC ']), 5), ['This is the key of the server:\n§\nWhy does ssh refuse it?', 'deploy_key: |\n§\nhost: 10.0.0.4', '$ cat ~/.ssh/id_ed25519\n§\n$']],
  ['Password of a database', password, ['Connect to postgres://shop:§@db.acme.test:5432/shop and count the orders.', 'spring.datasource.username=shop\nspring.datasource.password=§', 'psql "host=db user=shop password=§ dbname=shop"']],
  ['Password in settings', password, ['The admin password is §, log in and look at the page.', 'services:\n  db:\n    environment:\n      MYSQL_ROOT_PASSWORD: §', 'PATH=/usr/bin\nADMIN_PASSWORD=§\nHOME=/root']],
]

// ── all of them ─────────────────────────────────────────────────────────────

export function pieces(seed = 2393): Piece[] {
  const m = new Maker(randomFrom(seed))
  const personal = Object.entries(PERSONAL).flatMap(([kind, { countries, file, printed }]) =>
    COUNTRIES.flatMap((country) => {
      const of = (countries as Partial<Of>)[country]
      if (!of) return []
      const [says, value] = of
      return [says, file, printed].map((text, i): Piece => {
        const written = typeof value === 'string' ? value : value(m)
        return { id: `${kind} ${country} ${i + 1}`, of: 'personal', kind, text: text.replaceAll('§', () => written), value: written }
      })
    }),
  )
  const keys = KEYS.flatMap(([kind, make, texts]) =>
    texts.map((text, i): Piece => {
      const value = make(m)
      return { id: `${kind} ${i + 1}`, of: 'key', kind, text: text.replaceAll('§', () => value), value }
    }),
  )
  return [...personal, ...keys]
}

/** Whether something of a value stands in what a model gets: the whole of it however it is written, a word of a name or an address, or half of a key. */
export function reaches({ value, kind, of }: Piece, text: string): boolean {
  const bare = (words: string) => words.normalize('NFC').replace(/[\s./,()-]/g, '').toLowerCase()
  if (bare(text).includes(bare(value))) return true
  if (kind === 'name' || kind === 'address') return value.split(/[\s,]+/).some((word) => word.length > 3 && text.includes(word))
  if (of !== 'key' || value.length < 24) return false
  const half = Math.ceil(value.length / 2)
  return text.includes(value.slice(0, half)) || text.includes(value.slice(-half))
}

"""
Writes the made-up scans of DRD-5 into scans/: pictures of printed pages, as an office scanner makes them (300 dpi, black
and white, a little noise, not quite straight), with the true text of each page in scans/pages.json. Every name, company
and number is invented. Run it with Pillow 10 or later and the Liberation fonts installed:

    python3 make-scans.py

The files are committed, so the tests need neither.
"""
import io, json, os, random, textwrap, zlib
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont
from pypdf import PdfReader, PdfWriter

HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'scans')
FONTS = '/usr/share/fonts/truetype/liberation'
A4 = (2480, 3508)  # 300 dpi
FACES = {'serif': 'LiberationSerif-Regular.ttf', 'sans': 'LiberationSans-Regular.ttf', 'mono': 'LiberationMono-Regular.ttf'}
random.seed(5)

CONTRACT = [
"""SERVICE AGREEMENT

between Larkfield Logistics Limited, 14 Harbour Road, Bristol (the "Customer"), and Nordbridge Software GmbH, Lindenallee 7, Hamburg (the "Supplier").

1. Subject of the agreement

1.1 The Supplier builds and maintains a web shop for the Customer. The shop shows the stock of three warehouses and takes orders in English and German.

1.2 The Supplier delivers the source code, the build scripts and the operating manual with each release.

1.3 Work that is not named in Annex A is ordered in writing. An email from the project manager of the Customer is enough.

2. Term

2.1 This agreement starts on 1 February 2027 and runs for 36 months. It is extended by 12 months each time unless one party ends it in writing three months before the end.""",
"""3. Fees and payment

3.1 The Customer pays a monthly fee of 8,450.00 EUR plus VAT. Work ordered under section 1.3 is charged at 112.50 EUR an hour.

3.2 The Supplier sends its invoice by the fifth working day of each month. An invoice is due within 30 days after the Customer received it.

3.3 If the Customer pays late, the Supplier may charge interest of 5 percent a year on the open amount. It must first send a reminder that gives another 10 days.

4. Availability

4.1 The shop is available for 99.5 percent of each calendar month. Planned maintenance on Sundays between 02:00 and 06:00 does not count.

4.2 For each full hour below that figure the monthly fee is reduced by 2 percent, but never by more than 20 percent.""",
"""5. Support

5.1 The Supplier answers a fault that stops orders within one hour, day and night. It answers every other fault within one working day.

5.2 The Customer reports faults through the support page. It names what happened, when, and which order was concerned.

6. Data protection

6.1 The Supplier stores the data of buyers in the European Union only.

6.2 Personal data of buyers is deleted 24 months after their last order, unless tax law asks for a longer time.

6.3 The Supplier tells the Customer about a loss of data within 24 hours after it knew of it.""",
"""7. Liability

7.1 Each party is liable without limit for damage that it caused on purpose or by gross negligence.

7.2 In every other case the liability of the Supplier is limited to the fees of the last twelve months.

7.3 The Supplier keeps a daily copy of the shop database in a second data centre at least 200 kilometres away.

8. Ending the agreement early

8.1 Either party may end this agreement at once if the other party breaks a main duty and does not repair this within 21 days after a written warning.

8.2 After the end the Supplier hands over all data in a common format and helps the next supplier for up to 40 hours.""",
"""9. Final terms

9.1 Changes of this agreement must be made in writing. This is also true for a change of this sentence.

9.2 If one term is not valid, the others stay in force.

9.3 The courts of Bristol decide any dispute.

Annex A lists the first release: product pages, search, basket, payment by card and by invoice, and the export of orders to the warehouse system.

Bristol, 11 January 2027

For the Customer: Maren Holloway, Head of Purchasing

For the Supplier: Tobias Reiter, Managing Director""",
]

GERMAN = {
'serif': """Richtlinie für Rücksendungen

1. Kundinnen und Kunden können Ware innerhalb von 30 Tagen nach Erhalt zurückgeben. Die Frist beginnt am Tag nach der Zustellung.

2. Der Kaufpreis wird spätestens zehn Werktage nach Eingang der Rücksendung erstattet. Die Überweisung erfolgt auf das Konto, von dem bezahlt wurde.

3. Größere Stücke über 40 Kilogramm holt eine Spedition ab. Die Kosten dafür trägt das Geschäft, außer die Ware wurde beschädigt zurückgegeben.

4. Von der Rückgabe ausgeschlossen sind Maßanfertigungen, geöffnete Pflegemittel und persönliche Gravuren.

5. Bei Verzögerungen erhält die Kundschaft eine Nachricht mit dem voraussichtlichen Termin.""",
'sans': """Dienstanweisung Wareneingang

Jede Lieferung wird am Tor geprüft, bevor sie ins Lager kommt. Geprüft werden Menge, Zustand und Mindesthaltbarkeit.

Fehlt der Lieferschein, bleibt die Ware in der gelben Zone, bis der Einkauf sie freigibt. Das gilt auch für Teillieferungen.

Beschädigte Packstücke werden fotografiert. Das Foto gehört zur Meldung im Lagersystem und wird sechs Monate aufbewahrt.

Kühlware muss innerhalb von 20 Minuten eingelagert sein. Liegt die Temperatur über 7 Grad, wird die Annahme verweigert.

Für Rückfragen ist die Schichtleitung zuständig, nachts der Bereitschaftsdienst.""",
'mono': """Prüfprotokoll Notstromanlage

Datum der Prüfung: 14. Oktober 2026
Ort: Rechenzentrum Süd, Gebäude 3

Der Motor startete nach 9 Sekunden. Die Umschaltung dauerte 12 Sekunden und lag unter dem Grenzwert von 15 Sekunden.

Der Tank war zu 82 Prozent gefüllt. Das reicht für 31 Stunden Betrieb bei voller Last.

Ein Kühlschlauch zeigt Risse. Er muss vor der nächsten Prüfung im März ausgetauscht werden.""",
}

ROTATED = """Fire safety inspection

The inspector walked through all four floors on 3 September 2026. Two of the emergency exits on the second floor were blocked by boxes. They were cleared during the visit.

Every extinguisher was checked in the last twelve months. The alarm was heard in every room except the archive in the basement, where a second siren must be installed by the end of November.

The assembly point behind the car park is marked and lit. The next inspection takes place in one year."""

STAMPED = """Order confirmation 2026-1187

We confirm your order of 24 November 2026. We will deliver 120 desk lamps and 45 office chairs to your branch in Leeds.

The goods leave our warehouse in week 51. The carrier calls your reception one hour before the delivery.

Please check the goods within five working days and write to us if something is missing or broken. After that time we can no longer accept a complaint about visible damage.

The agreed price is 14,310.00 GBP including delivery. It is due 30 days after the date of the invoice."""

BLURRED = """Meeting notes of the steering group

The group met on 9 December 2026 and agreed on three points. The new price list starts in March. The old portal is switched off at the end of June. Each branch names one person who answers questions about the change.

The budget for training was not decided. The group asks for a second offer before the end of January."""

TEXT_PAGES = ['Page {n} of the operating manual. It is written text, not a picture. Chapter {n} explains how pump number {n} is started, checked and stopped.' for _ in range(10)]
SCANNED_IN_THE_MIDDLE = """Chapter 6: Emergency stop

Press the red button beside the door. The pump stops within two seconds and the valve closes.

Call the shift leader before you start the pump again. Write the time and the reason into the pump book."""


def printed(text, face, size=46, margin=250, columns=None, turn=0.5, picture='bw'):
    page = Image.new('L', A4, 255)
    draw = ImageDraw.Draw(page)
    font = ImageFont.truetype(os.path.join(FONTS, FACES[face]), size)
    width = columns or int((A4[0] - 2 * margin) / font.getlength('n' * 100) * 100 * 1.08)
    y = 300
    for paragraph in text.split('\n'):
        for line in textwrap.wrap(paragraph, width) or ['']:
            draw.text((margin, y), line, font=font, fill=20)
            y += int(size * 1.42)
    page = page.rotate(turn, resample=Image.BICUBIC, fillcolor=255)
    return scanned(page) if picture == 'bw' else page


def scanned(page, blur=0.8, specks=350):
    """A copy machine's page: soft edges, a few specks, then black and white."""
    noise = Image.effect_noise(page.size, 26)
    page = ImageChops.add(page.filter(ImageFilter.GaussianBlur(blur)), noise, scale=1, offset=-128)
    draw = ImageDraw.Draw(page)
    for _ in range(specks):
        x, y = random.randrange(page.width), random.randrange(page.height)
        draw.ellipse((x, y, x + random.randrange(1, 4), y + random.randrange(1, 4)), fill=0)
    return page.point(lambda v: 255 if v > 118 else 0).filter(ImageFilter.MedianFilter(3)).convert('1')


def stamp(page):
    """A round stamp over the last lines, as an accounts office puts it there."""
    ink = Image.new('L', (720, 720), 255)
    draw = ImageDraw.Draw(ink)
    draw.ellipse((20, 20, 700, 700), outline=120, width=12)
    draw.ellipse((120, 120, 600, 600), outline=120, width=5)
    big = ImageFont.truetype(os.path.join(FONTS, 'LiberationSans-Bold.ttf'), 84)
    draw.text((360, 320), 'RECEIVED', font=big, fill=120, anchor='mm')
    draw.text((360, 420), '27 NOV 2026', font=ImageFont.truetype(os.path.join(FONTS, 'LiberationSans-Bold.ttf'), 52), fill=120, anchor='mm')
    ink = ink.rotate(18, resample=Image.BICUBIC, fillcolor=255)
    out = page.copy()
    out.paste(ImageChops.multiply(out.crop((1350, 760, 2070, 1480)), ink), (1350, 760))
    return out


class Pdf:
    """A PDF of pictures and of lines in Helvetica, written by hand so that nothing but the page is in it."""

    def __init__(self):
        self.objects = [None, None]
        self.pages = []

    def add(self, body):
        self.objects.append(body)
        return len(self.objects)

    def page(self, content, resources, rotate=0, size=(595.2, 841.9)):
        stream = self.add(b'<< /Length %d >>\nstream\n' % len(content) + content + b'\nendstream')
        extra = b' /Rotate %d' % rotate if rotate else b''
        self.pages.append(self.add(b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 %.1f %.1f]%s /Resources << %s >> /Contents %d 0 R >>' % (*size, extra, resources, stream)))

    def picture(self, image, rotate=0):
        data = io.BytesIO()
        if image.mode == '1':
            image.save(data, 'TIFF', compression='group4', tiffinfo={278: image.height})
            tiff = Image.open(io.BytesIO(data.getvalue()))
            start, size = tiff.tag_v2[273][0], tiff.tag_v2[279][0]
            stream = data.getvalue()[start:start + size]
            black_is_0 = tiff.tag_v2[262] == 1
            kind = b'/BitsPerComponent 1 /Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns %d /Rows %d /BlackIs1 %s >>' % (image.width, image.height, b'true' if black_is_0 else b'false')
        else:
            image.save(data, 'JPEG', quality=38)
            stream = data.getvalue()
            kind = b'/BitsPerComponent 8 /Filter /DCTDecode'
        name = self.add(b'<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceGray %s /Length %d >>\nstream\n' % (image.width, image.height, kind, len(stream)) + stream + b'\nendstream')
        size = (595.2, 841.9) if image.height > image.width else (841.9, 595.2)
        self.page(b'q %.1f 0 0 %.1f 0 0 cm /I Do Q' % size, b'/XObject << /I %d 0 R >>' % name, rotate, size)

    def words(self, text):
        font = self.add(b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
        lines = textwrap.wrap(text, 80)
        body = b'BT /F 12 Tf 60 760 Td 16 TL ' + b' '.join(b'(%s) Tj T*' % l.encode() for l in lines) + b' ET'
        self.page(body, b'/Font << /F %d 0 R >>' % font)

    def save(self, name):
        self.objects[0] = b'<< /Type /Catalog /Pages 2 0 R >>'
        self.objects[1] = b'<< /Type /Pages /Kids [%s] /Count %d >>' % (b' '.join(b'%d 0 R' % p for p in self.pages), len(self.pages))
        out = io.BytesIO(b'%PDF-1.4\n')
        out.seek(0, 2)
        at = []
        for i, body in enumerate(self.objects):
            at.append(out.tell())
            out.write(b'%d 0 obj\n' % (i + 1) + body + b'\nendobj\n')
        xref = out.tell()
        out.write(b'xref\n0 %d\n0000000000 65535 f \n' % (len(at) + 1) + b''.join(b'%010d 00000 n \n' % a for a in at))
        out.write(b'trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n' % (len(at) + 1, xref))
        with open(os.path.join(HERE, name), 'wb') as f:
            f.write(out.getvalue())


pages = []


def note(file, number, text, language, clean=True):
    pages.append({'file': file, 'page': number, 'language': language, 'clean': clean, 'text': text})


os.makedirs(HERE, exist_ok=True)

pdf = Pdf()
for i, text in enumerate(CONTRACT):
    pdf.picture(printed(text, 'serif', 48, turn=[0.4, -0.5, 0.2, 0.7, -0.3][i]))
    note('contract-en.pdf', i + 1, text, 'en')
pdf.save('contract-en.pdf')

pdf = Pdf()
for i, (face, text) in enumerate(GERMAN.items()):
    pdf.picture(printed(text, face, {'serif': 48, 'sans': 44, 'mono': 40}[face], turn=[0.5, -0.4, 0.3][i]))
    note('pages-de.pdf', i + 1, text, 'de')
pdf.save('pages-de.pdf')

pdf = Pdf()
pdf.picture(printed(ROTATED, 'sans', 44).transpose(Image.ROTATE_90))
note('rotated-en.pdf', 1, ROTATED, 'en')
pdf.save('rotated-en.pdf')

pdf = Pdf()
pdf.picture(stamp(printed(STAMPED, 'sans', 46, picture='grey')))
note('stamped-en.pdf', 1, STAMPED, 'en', clean=False)
pdf.save('stamped-en.pdf')

pdf = Pdf()
bad = printed(BLURRED, 'serif', 40, picture='grey').resize((620, 877), Image.BILINEAR).filter(ImageFilter.GaussianBlur(1.6)).resize(A4, Image.BILINEAR)
pdf.picture(ImageChops.add(bad, Image.effect_noise(A4, 60), scale=1, offset=-128).resize((1240, 1754)))
note('blurred-en.pdf', 1, BLURRED, 'en', clean=False)
pdf.save('blurred-en.pdf')

pdf = Pdf()
for n in range(1, 11):
    if n == 6:
        pdf.picture(printed(SCANNED_IN_THE_MIDDLE, 'sans', 48))
        note('mixed-10-pages.pdf', n, SCANNED_IN_THE_MIDDLE, 'en')
    else:
        pdf.words(TEXT_PAGES[n - 1].format(n=n))
pdf.save('mixed-10-pages.pdf')

# a scanned page between two with a picture each, put together from two finished files
writer, drawn, scanned = PdfWriter(), PdfReader(os.path.join(HERE, '../pictures.pdf')), PdfReader(os.path.join(HERE, 'contract-en.pdf'))
for page in (drawn.pages[0], scanned.pages[3], drawn.pages[1]):
    writer.add_page(page)
writer.write(os.path.join(HERE, 'pictures-and-scan.pdf'))

with open(os.path.join(HERE, 'pages.json'), 'w') as f:
    json.dump(pages, f, ensure_ascii=False, indent=1)
    f.write('\n')

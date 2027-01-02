"""
Writes the pictures of this folder: five of 40 made-up invoices as scans and photos (several fonts, angles, noise, shadows, a page on its side, photos
from a slant) with what is printed on each in invoices.json, and pages of other kinds. Every name, company and number is invented. It needs Pillow 10
or later, numpy, and the fonts Liberation, DejaVu, Carlito, Caladea and FreeFont; for the page written by hand also Homemade Apple (its file as HAND_FONT).

    python3 make-pictures.py              # writes the files that are committed
    python3 make-pictures.py /tmp/forty   # writes all 40 invoices there, for bench/read-invoices.ts

The files are committed, so the tests need none of this.
"""
import json, math, os, random, subprocess, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.abspath(__file__))
KEPT = ['scan-06.webp', 'scan-08.webp', 'photo-24.jpg', 'photo-30.jpg', 'photo-38.jpg']
FONTS = '/usr/share/fonts'
FACES = {
    'sans': 'LiberationSans-Regular.ttf', 'serif': 'LiberationSerif-Regular.ttf', 'mono': 'LiberationMono-Regular.ttf', 'dejavu': 'DejaVuSans.ttf',
    'dejavu-serif': 'DejaVuSerif.ttf', 'carlito': 'Carlito-Regular.ttf', 'caladea': 'Caladea-Regular.ttf', 'freesans': 'FreeSans.ttf',
}
PATHS = {name: os.path.join(folder, name) for folder, _, names in os.walk(FONTS) for name in names}
W, H = 1654, 2339  # A4 at 200 dots an inch

COMPANIES = ['Nordwerk GmbH', 'Larkfield Pumps Ltd', 'Ostmühle KG', 'Hafen Papier AG', 'Bluestone Tools Ltd', 'Söderberg Möbel GmbH', 'Kestrel Printing Ltd', 'Lindenhof Gärtnerei']
STREETS = ['Lindenallee 7, 20457 Hamburg', '14 Harbour Road, Bristol BS1 4XY', 'Am Mühlbach 3, 87435 Kempten', '2 Mill Lane, Leeds LS1 6QR']
THINGS = {'en': ['Pump P-20', 'Seal ring 40 mm', 'Office chair', 'Paper A4, 500 sheets', 'Desk lamp', 'Hose, 5 m', 'Filter set', 'Assembly, hours'],
          'de': ['Pumpe P-20', 'Dichtring 40 mm', 'Bürostuhl', 'Papier A4, 500 Blatt', 'Schreibtischlampe', 'Schlauch, 5 m', 'Filtersatz', 'Montage, Stunden']}
MONTHS = {'en': ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
          'de': ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']}
WORDS = {'en': dict(title='Invoice', number='Invoice number', date='Date', customer='Customer', sum='Total', net='Net', vat='VAT', item='Item', pieces='Pieces', price='Price', amount='Amount', pay='Please pay within 14 days to this account:', thanks='Thank you for your order.'),
         'de': dict(title='Rechnung', number='Rechnungsnummer', date='Datum', customer='Kunde', sum='Gesamtbetrag', net='Netto', vat='MwSt.', item='Artikel', pieces='Menge', price='Preis', amount='Betrag', pay='Bitte zahlen Sie innerhalb von 14 Tagen auf dieses Konto:', thanks='Vielen Dank für Ihren Auftrag.')}


def money(cents, lang):
    whole, rest = divmod(cents, 100)
    groups = f'{whole:,}'
    return f'{groups}.{rest:02d}' if lang == 'en' else f"{groups.replace(',', '.')},{rest:02d}"


def iban(rng):
    account = ''.join(str(rng.randrange(10)) for _ in range(18))
    check = 98 - int(account + '131400') % 97
    whole = f'DE{check:02d}{account}'
    return ' '.join(whole[i:i + 4] for i in range(0, len(whole), 4))


def page(rng, lang, face, size):
    """The page as it was printed, and what stands on it."""
    words, font = WORDS[lang], ImageFont.truetype(PATHS[FACES[face]], size)
    large = ImageFont.truetype(PATHS[FACES[face]], int(size * 1.7))
    year, month, day = 2026, rng.randrange(1, 13), rng.randrange(1, 28)
    date = rng.choice([f'{day:02d}.{month:02d}.{year}', f'{year}-{month:02d}-{day:02d}', f'{day}. {MONTHS[lang][month - 1]} {year}' if lang == 'de' else f'{day} {MONTHS[lang][month - 1]} {year}'])
    number = rng.choice([f'{rng.randrange(10000, 99999)}', f'INV-{year}-{rng.randrange(1000, 9999)}', f'RE{rng.randrange(100000, 999999)}', f'{year}/{rng.randrange(100, 999)}-{rng.choice("ABCDEFGH")}'])
    rows = []
    for thing in rng.sample(THINGS[lang], rng.randrange(2, 6)):
        pieces, price = rng.randrange(1, 40), rng.randrange(150, 48000)
        rows.append((thing, pieces, price, pieces * price))
    net = sum(row[3] for row in rows)
    vat = round(net * 0.19)
    account = iban(rng)
    image = Image.new('L', (W, H), 255)
    draw = ImageDraw.Draw(image)
    texts = []
    print_text = draw.text
    def text_at(at, text, **how):
        print_text(at, text, **how)
        texts.append(text)
    draw.text = text_at
    line, left, right = int(size * 1.55), 150, W - 150
    y = 150
    draw.text((left, y), rng.choice(COMPANIES), font=large, fill=0)
    y += int(line * 1.4)
    draw.text((left, y), rng.choice(STREETS), font=font, fill=30)
    y += line * 3
    draw.text((left, y), words['title'], font=large, fill=0)
    y += line * 2
    fields = [(words['number'], number), (words['date'], date), (words['customer'], f'K-{rng.randrange(1000, 9999)}')]
    beside = left + int(size * 11)
    for name, value in fields:
        draw.text((left, y), name, font=font, fill=0)
        draw.text((beside, y), value, font=font, fill=0)
        y += line
    y += line
    columns = [left, left + int((right - left) * 0.52), left + int((right - left) * 0.76), right]
    def row(texts, y):
        draw.text((columns[0], y), texts[0], font=font, fill=0)
        for text, end in zip(texts[1:], columns[1:]):
            draw.text((end - draw.textlength(text, font=font), y), text, font=font, fill=0)
    row([words['item'], words['pieces'], words['price'], words['amount']], y)
    y += line
    draw.line((left, y, right, y), fill=60, width=2)
    y += line // 2
    for thing, pieces, price, amount in rows:
        row([thing, str(pieces), money(price, lang), money(amount, lang)], y)
        y += line
    draw.line((left, y + 4, right, y + 4), fill=60, width=2)
    y += line // 2
    row([words['net'], '', '', money(net, lang)], y)
    y += line
    row([f"{words['vat']} 19 %", '', '', money(vat, lang)], y)
    y += line
    total = f'{money(net + vat, lang)} EUR' if lang == 'de' else f'EUR {money(net + vat, lang)}'
    row([words['sum'], '', '', total], y)
    y += line * 3
    draw.text((left, y), words['pay'], font=font, fill=0)
    y += line
    draw.text((left, y), f'IBAN {account}', font=font, fill=0)
    y += line * 2
    draw.text((left, y), words['thanks'], font=font, fill=0)
    truth = dict(texts=[text for text in texts if text], lang=lang, face=face, number=number, date=date, sum=money(net + vat, lang), iban=account, rows=[[thing, str(pieces), money(price, lang), money(amount, lang)] for thing, pieces, price, amount in rows])
    return image, truth


def scan(rng, image, angle, noise, bilevel):
    """As a scanner makes it: not quite straight, with specks, sometimes only black and white."""
    image = image.rotate(angle, resample=Image.BICUBIC, expand=False, fillcolor=255)
    pixels = np.asarray(image.filter(ImageFilter.GaussianBlur(0.6)), dtype=np.float32)
    numbers = np.random.default_rng(rng.randrange(1 << 30))
    pixels = pixels * 0.93 + 8 + numbers.normal(0, noise, pixels.shape)
    for _ in range(60):
        x, y, r = rng.randrange(W - 4), rng.randrange(H - 4), rng.randrange(1, 4)
        pixels[y:y + r, x:x + r] = 40
    pixels = np.clip(pixels, 0, 255).astype(np.uint8)
    return Image.fromarray(np.where(pixels > 150, 255, 0).astype(np.uint8) if bilevel else pixels)


def photo(rng, image, angle, slant, dark, blur, width):
    """As a phone takes it: on a table, turned, from a slant, with a shadow over it."""
    height = width * 4 // 3
    paper = image.convert('L')
    scale = width * 0.80 / W
    w, h = W * scale, H * scale
    if h > height * 0.88:
        scale *= height * 0.88 / h
        w, h = W * scale, H * scale
    corners = [(-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2)]
    if angle > 6:
        corners = [(x * 0.86, y * 0.86) for x, y in corners]
    a = math.radians(angle)
    places = []
    for x, y in corners:
        x, y = x * math.cos(a) - y * math.sin(a), x * math.sin(a) + y * math.cos(a)
        depth = 1 + slant * y / h
        places.append((width / 2 + x * depth, height / 2 + y * depth))
    # from the photo back to the paper
    system, known = [], []
    for (x, y), (u, v) in zip(places, [(0, 0), (W, 0), (W, H), (0, H)]):
        system += [[x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]]
        known += [u, v]
    way = np.linalg.solve(np.array(system), np.array(known))
    numbers = np.random.default_rng(rng.randrange(1 << 30))
    grain = numbers.normal(0, 1, (height, width))
    table = 92 + 14 * np.sin(np.arange(width) / 37.0)[None, :] + grain * 5
    # the paper is reduced first, or thin strokes fall between two pixels
    seen = np.asarray(paper.filter(ImageFilter.GaussianBlur(max(0.4, 0.45 / scale))).transform((width, height), Image.PERSPECTIVE, way, Image.BICUBIC, fillcolor=0), dtype=np.float32)
    mask = np.asarray(Image.new('L', (W, H), 255).transform((width, height), Image.PERSPECTIVE, way, Image.BILINEAR, fillcolor=0), dtype=np.float32) / 255
    y, x = np.mgrid[0:height, 0:width]
    side = rng.uniform(0, math.pi * 2)
    light = 1 - dark * (0.5 + 0.5 * np.clip(((x - width / 2) * math.cos(side) + (y - height / 2) * math.sin(side)) / (width * 0.55), -1, 1))
    whole = (seen * 0.86 + 22) * mask + table * (1 - mask)
    whole = np.clip(whole * light + grain[::-1] * 3.5, 0, 255).astype(np.uint8)
    return Image.fromarray(whole).filter(ImageFilter.GaussianBlur(blur))


def invoices(kept):
    truths = []
    faces = list(FACES)
    for i in range(40):
        name = f'scan-{i + 1:02d}.webp' if i < 20 else f'photo-{i + 1:02d}.jpg'
        if kept and name not in kept: continue
        rng = random.Random(4711 + i)
        lang = 'de' if i % 2 else 'en'
        image, truth = page(rng, lang, faces[i % len(faces)], [30, 34, 28, 32][i // 8 % 4])
        if i < 20:
            angle = [0.4, -1.2, 2.5, -3.0, 0][i % 5]
            made = scan(rng, image, angle, [4, 9, 16][i % 3], i % 4 == 1)
            angle = -angle
            if i in (7, 14): made, angle = made.rotate(90 if i == 7 else 180, expand=True), angle + (270 if i == 7 else 180)
            made.save(os.path.join(HERE, name), 'WEBP', quality=45, method=6)
        else:
            angle, slant = [2, -6, 15, -15, 9][i % 5], [0.02, 0.05, 0.0, 0.08][i % 4]
            dark, blur, width = [0.15, 0.4, 0.62][i % 3], [0.4, 0.8, 1.1][i % 3], [2100, 1800, 2400, 1600][i % 4]
            made = photo(rng, image, angle, slant, dark, blur, width)
            made.save(os.path.join(HERE, name), 'JPEG', quality=58)
        truths.append(truth | dict(file=name, angle=angle))
    with open(os.path.join(HERE, 'invoices.json'), 'w') as out:
        json.dump(truths, out, ensure_ascii=False, indent=1)
        out.write('\n')


LEFT = '''The pump runs without a load for ten minutes before the first test. Write down the pressure at the start and at the end. If it falls by more than two bar, look for a leak at the seal ring and at the hose. A worn ring is changed at once, because it damages the shaft. The old part goes back to the store with its number. Nobody works on the pump while it is under pressure. The valve is closed first, then the power is taken away.'''
RIGHT = '''After the repair the pump is filled with clean water. The second test takes twenty minutes. The person who did the repair does not do the test. Two people sign the sheet, and one copy stays with the machine. A photo of the plate is added when the number cannot be read. The next inspection is due after six months or after two thousand hours of work, whichever comes first. The office keeps the sheets for ten years.'''


def font(name, size):
    return ImageFont.truetype(PATHS[name], size)


def wrap(d, text, f, width):
    lines, line = [], ''
    for w in text.split():
        t = (line + ' ' + w).strip()
        if d.textlength(t, font=f) > width: lines.append(line); line = w
        else: line = t
    return lines + [line]


def grain(im, s, seed):
    a = np.asarray(im, dtype=np.float32); a = a * 0.94 + 6 + np.random.default_rng(seed).normal(0, s, a.shape); return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))


def pages():
    # two columns of text
    im = Image.new('L', (W, H), 255); d = ImageDraw.Draw(im); f = font('LiberationSerif-Regular.ttf', 34)
    d.text((150, 150), 'How to repair a pump', font=font('LiberationSerif-Bold.ttf', 56), fill=0)
    for x, text in ((150, LEFT), (860, RIGHT)):
        y = 300
        for l in wrap(d, text, f, 620): d.text((x, y), l, font=f, fill=10); y += 48
    grain(im, 5, 1).save(f'{HERE}/columns.webp', quality=45)
    # a table with lines, side by side with nothing
    im = Image.new('L', (W, 1200), 255); d = ImageDraw.Draw(im); f = font('LiberationSans-Regular.ttf', 32)
    d.text((150, 80), 'Delivery note 7731', font=font('LiberationSans-Bold.ttf', 48), fill=0)
    rows = [['Position', 'Article', 'Ordered', 'Delivered'], ['1', 'Seal ring 40 mm', '120', '118'], ['2', 'Hose clamp', '60', '60'], ['3', 'Pump P-20', '4', '3'], ['4', 'Filter set', '15', '15']]
    xs = [150, 340, 860, 1180, 1500]
    for r, row in enumerate(rows):
        y = 220 + r * 80
        for x in xs: d.line((x, y, x, y + 80), fill=0, width=3)
        for yy in (y, y + 80): d.line((xs[0], yy, xs[-1], yy), fill=0, width=3)
        for x, t in zip(xs, row): d.text((x + 20, y + 20), t, font=f, fill=0)
    d.text((150, 720), 'Received on 12 May 2026 by the warehouse in Hall 4.', font=f, fill=0)
    grain(im, 5, 2).save(f'{HERE}/table.webp', quality=45)
    # two languages on one page
    im = Image.new('L', (W, 1200), 255); d = ImageDraw.Draw(im); f = font('DejaVuSans.ttf', 32)
    for i, l in enumerate(['Bitte schließen Sie das Ventil, bevor Sie den Schlauch lösen.', 'Größere Schäden melden Sie sofort dem Büro.', '', 'Please close the valve before you loosen the hose.', 'Report larger damage to the office at once.']): d.text((150, 150 + i * 60), l, font=f, fill=0)
    grain(im, 5, 3).save(f'{HERE}/two-languages.webp', quality=45)
    # written by hand
    if os.environ.get('HAND_FONT'):
        im = Image.new('L', (W, 1200), 255); d = ImageDraw.Draw(im); f = ImageFont.truetype(os.environ['HAND_FONT'], 64)
        for i, l in enumerate(['Dear colleagues,', 'the pump in hall four is loud again.', 'I have closed the valve at 14:30 and', 'called the service. They come on Friday.', 'Please do not switch it on until then.', 'Best regards, Hanna']): d.text((150 + i * 7, 120 + i * 120), l, font=f, fill=40)
        grain(im, 7, 4).rotate(1.5, fillcolor=244).save(f'{HERE}/hand.webp', quality=45)
    # scribbles: writing that no font has
    rng = random.Random(5); im = Image.new('L', (W, 1200), 250); d = ImageDraw.Draw(im)
    for i in range(7):
        x, y = 150, 160 + i * 130; pts = []
        while x < 1450:
            for t in range(12): pts.append((x + 26 * math.cos(t / 11 * 6.3) * rng.uniform(.5, 1.2) + t * 3, y + rng.choice([18, 26, 48]) * math.sin(t / 11 * 6.3)))
            x += rng.uniform(26, 48)
            if rng.random() < .16: d.line(pts, fill=45, width=5, joint='curve'); pts = []; x += 40
        if pts: d.line(pts, fill=45, width=5, joint='curve')
    grain(im, 7, 5).save(f'{HERE}/scribbles.webp', quality=45)
    Image.new('L', (W, H), 250).save(f'{HERE}/empty.webp', quality=30)
    grain(Image.new('L', (W, H), 250), 5, 6).save(f'{HERE}/empty-grain.webp', quality=30)
    # a receipt: narrow, thermal print, dark photo with a fold
    im = Image.new('L', (760, 1900), 235); d = ImageDraw.Draw(im); f = font('LiberationMono-Regular.ttf', 30)
    lines = ['      HARBOUR CAFE', '   12 Quay Street, Hull', '', '2 Coffee          7.00', '1 Tea             2.80', '3 Cake           13.50', '1 Water 0.5 l     2.20', '-----------------------', 'Total GBP        25.50', 'VAT 20 %          4.25', 'Card ****1881', '', '03/06/2026 14:52', 'Till 3  Receipt 004418', '', 'Thank you!']
    for i, l in enumerate(lines): d.text((60, 90 + i * 52), l, font=f, fill=70)
    a = np.asarray(im, dtype=np.float32); y, x = np.mgrid[0:1900, 0:760]
    big = np.full((2400, 1500), 60, dtype=np.float32); big += np.random.default_rng(7).normal(0, 6, big.shape); big[250:2150, 370:1130] = a * (1 - 0.18 * (np.abs(y - 900) < 14))
    big *= np.linspace(0.75, 0.22, 1500)[None, :]; big += np.random.default_rng(8).normal(0, 2.5, big.shape)
    Image.fromarray(np.clip(big, 0, 255).astype(np.uint8)).rotate(-4, fillcolor=18).filter(ImageFilter.GaussianBlur(0.8)).save(f'{HERE}/receipt-dark.jpg', quality=60)


def kinds():
    """The first scans as a scanner, a fax machine and a phone would send them. The phone's kind needs heif-enc of libheif."""
    first, second = [Image.open(f'{HERE}/scan-{n}.webp').convert('L') for n in ('06', '08')]
    ink = lambda im: im.point(lambda v: 255 if v > 140 else 0).convert('1')
    ink(first).save(f'{HERE}/two-pages.tif', save_all=True, append_images=[ink(second)], compression='group4', dpi=(200, 200))
    ink(first.resize((1700, first.height * 1700 // first.width // 2))).save(f'{HERE}/fax.tif', compression='group4', dpi=(204, 98))
    first.save(f'{HERE}/photo.png'); subprocess.run(['heif-enc', '-q', '20', f'{HERE}/photo.png', '-o', f'{HERE}/photo.heic'], check=True); os.remove(f'{HERE}/photo.png')


def large():
    """A receipt on a table with 48 million dots, as newer phones take their photos. It needs heif-enc of libheif."""
    im = Image.new('RGB', (8064, 6048), (120, 90, 64)); d = ImageDraw.Draw(im); f = font('DejaVuSans-Bold.ttf', 420)
    d.rectangle((1200, 500, 6864, 5548), fill=(246, 244, 238)); d.rectangle((3732, 120, 4332, 380), fill=(220, 30, 30))
    for i, line in enumerate(['KESTREL BAKERY', 'Receipt 20931', '4 x Bread  12.40', '1 x Cake  21.60', 'TOTAL EUR  34.00']): d.text((1600, 900 + i * 900), line, font=f, fill=(25, 25, 25))
    im.save(f'{HERE}/photo-48.png'); subprocess.run(['heif-enc', '-q', '35', f'{HERE}/photo-48.png', '-o', f'{HERE}/photo-48.heic'], check=True); os.remove(f'{HERE}/photo-48.png')


def note():
    """A delivery note on a table, turned by 15 degrees, with a drop of water on one number: nearly all of it can be read, and a person looks at the rest."""
    im = Image.new('L', (W, H), 255); d = ImageDraw.Draw(im); f = font('LiberationSans-Regular.ttf', 40); bold = font('LiberationSans-Bold.ttf', 40)
    d.text((160, 170), 'Nordwerk GmbH', font=font('LiberationSans-Bold.ttf', 62), fill=0)
    d.text((160, 250), 'Lindenallee 7, 20457 Hamburg', font=f, fill=0)
    d.text((160, 470), 'Delivery note 4711', font=font('LiberationSans-Bold.ttf', 56), fill=0)
    for i, (name, value) in enumerate([('Date', '21 December 2026'), ('Order', 'PO-88213'), ('To', 'Acme Dev, 14 Harbour Road, Bristol')]):
        d.text((160, 590 + i * 70), name, font=bold, fill=0); d.text((400, 590 + i * 70), value, font=f, fill=0)
    rows = [('Part', 'Ordered', 'Delivered'), ('Pump P-20', '12', '10'), ('Seal ring 40 mm', '40', '40'), ('Hose, 5 m', '36', '36'), ('Filter set', '15', '15')]
    for i, row in enumerate(rows):
        for x, text in zip((160, 820, 1160), row): d.text((x, 900 + i * 90), text, font=bold if i == 0 else f, fill=0)
        d.line((160, 965 + i * 90, 1490, 965 + i * 90), fill=0 if i == 0 else 150, width=3)
    d.text((160, 1420), 'Weight 212.50 kg, 3 boxes', font=f, fill=0)
    d.text((160, 1520), 'Received by the warehouse in Hall 4.', font=f, fill=0)
    drop = Image.new('L', (W, H), 0); ImageDraw.Draw(drop).ellipse((1148, 980, 1222, 1048), fill=255)
    wet = im.filter(ImageFilter.GaussianBlur(5)).point(lambda v: int(v * 0.8))
    im = Image.composite(wet, im, drop.filter(ImageFilter.GaussianBlur(5)))
    photo(random.Random(15), im, 15, 0.04, 0.25, 0.5, 1800).save(f'{HERE}/delivery-note.jpg', quality=52)


os.makedirs(HERE, exist_ok=True)
invoices(None if len(sys.argv) > 1 else KEPT)
if len(sys.argv) == 1: pages(); kinds(); large(); note()

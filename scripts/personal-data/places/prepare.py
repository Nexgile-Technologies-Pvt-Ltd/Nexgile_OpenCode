"""Makes the texts and the lists that train.ts learns the second small model from: towns, countries, regions, organisations and jobs (GRD-7, #2185).

Not part of the product and of no build. It needs pyarrow, and the files below in one folder. It never loads them itself.

    python -I scripts/personal-data/places/prepare.py <folder with the downloads> <empty folder for what it makes>
    bun scripts/personal-data/places/train.ts <that folder>

What has to be in the first folder, from where, and under which licence (all looked at on 31 December 2026):

    wiki_<l>_train.parquet, wiki_<l>_test.parquet   https://huggingface.co/datasets/mnaguib/WikiNER, CC BY 4.0; de, en, fr, es with their
                                                    tests, it, nl, pl, pt without
    nemotron_train.parquet, nemotron_test.parquet   https://huggingface.co/datasets/nvidia/Nemotron-PII, CC BY 4.0; made up
    nym_train.jsonl, nym_test.jsonl                 https://huggingface.co/datasets/Wismut/nym-pii-multilingual-data, MIT; made up
    cities500.zip, admin1.txt, admin2.txt, countryInfo.txt, alternateNamesV2.zip
                                                    https://download.geonames.org/export/dump/, CC BY 4.0: names of towns, regions and
                                                    countries in eight languages (admin1.txt is admin1CodesASCII.txt, admin2.txt is admin2Codes.txt)
    geo_<C>.zip for DE AT CH FR ES IT NL BE PL GB US   https://download.geonames.org/export/zip/<C>.zip, CC BY 4.0: villages with a postal code
    reg_<C>.zip for DE AT CH FR ES IT GB NL BE PL CZ SE DK HR PT US   https://download.geonames.org/export/dump/<C>.zip, CC BY 4.0: regions that are no
                                                    part of the administration, islands and mountains
    job_<l>.tsv, jobf_<l>.tsv, joba_<l>.tsv         https://query.wikidata.org, CC0: professions (wdt:P31 wd:Q28640): their names, their names
    job2_<l>.tsv, job2f_<l>.tsv, job2a_<l>.tsv      for women (wdt:P2521), and other names; the same of occupations (wd:Q12737077 and wd:Q57260825)
    job3_<l>.tsv                                    and of offices (wd:Q4164871), with the number of encyclopedias that write about them
    org_Q<number>.tsv                               https://query.wikidata.org, CC0: names of organisations of one kind, with that number;
    org2_<l>.tsv, org2a_<l>.tsv, org3_<l>.tsv,      of all that have an industry (wdt:P452), their other names, of all on a stock exchange
    org4_<l>.tsv                                    (wdt:P414), and of further kinds;
    org5_<country>_<n>.tsv                          of Germany, Austria, Switzerland, the United Kingdom and the United States (wdt:P17)
    reg_<l>.tsv, rega_<l>.tsv                       https://query.wikidata.org, CC0: historical and cultural regions, islands and mountains

No line of these texts gets into the repository or into the model file. The model holds numbers, and which phrases are often towns, countries,
regions, organisations or jobs, as bits that no phrase can be read out of.
"""

import ast
import collections
import json
import os
import random
import re
import sys
import unicodedata
import zipfile

import pyarrow.parquet as pq

DOWNLOADS, MADE = sys.argv[1:3]
LANGUAGES = ("de", "en", "fr", "es")
OTHERS = ("it", "nl", "pl", "pt")
ALL = LANGUAGES + OTHERS
# As `wordsOf` in words.ts cuts a text.
WORD = re.compile(r"[^\W\d_]+(?:['’‘`´-][^\W\d_]+)*|\d+|\n|[^\s\w]|_")
LATIN = re.compile(r"^[\u0020-\u024f\u1e00-\u1eff‘’]+$")


def plain(word):
    """As `plainOf` in features.ts writes a word: small, and without accents."""
    letters = (c for c in unicodedata.normalize("NFD", word) if not unicodedata.category(c).startswith("M"))
    return "".join(letters).replace("ß", "ss").lower()


def phrase(name):
    """`Frankfurt am Main` as the lists hold it: its words, small, with one space between them."""
    return " ".join(plain(word) for word in WORD.findall(name))


def at(name):
    return os.path.join(DOWNLOADS, name)


def lines_of(archive, name=None):
    with zipfile.ZipFile(at(archive)) as file:
        with file.open(name or archive.replace(".zip", ".txt")) as lines:
            for line in lines:
                yield line.decode("utf8").rstrip("\n").split("\t")


# --- the lists ---------------------------------------------------------------------------------------------------------------------------

# Countries as people write them, beside what GeoNames says.
MORE_COUNTRIES = {
    "de": "USA, Vereinigte Staaten, Vereinigte Staaten von Amerika, Amerika, Großbritannien, Vereinigtes Königreich, England, Schottland, Wales, Nordirland, Holland, Niederlande, die Niederlande, Tschechien, Tschechische Republik, "
          "Slowakei, die Slowakei, Türkei, die Türkei, Schweiz, die Schweiz, Bundesrepublik Deutschland, Südkorea, Nordkorea, Elfenbeinküste, Taiwan, Kosovo, Weißrussland, Belarus, Russland, Russische Föderation, Iran, der Iran, Irak, "
          "der Irak, Libanon, der Libanon, Sudan, Südsudan, Jemen, Vereinigte Arabische Emirate, Emirate, Saudi-Arabien, Südafrika, Neuseeland, Philippinen, Mongolei, Ukraine, die Ukraine, Moldau, Republik Moldau, Kapverden, Birma",
    "en": "USA, U.S.A., U.S., the U.S., US, the US, the States, United States, the United States, United States of America, America, UK, U.K., the UK, United Kingdom, Great Britain, Britain, England, Scotland, Wales, Northern Ireland, "
          "Holland, the Netherlands, Netherlands, Czech Republic, Czechia, South Korea, North Korea, Ivory Coast, Taiwan, Kosovo, Russia, Russian Federation, Iran, Iraq, UAE, United Arab Emirates, the Philippines, Burma, Vatican City",
    "fr": "États-Unis, les États-Unis, Royaume-Uni, Grande-Bretagne, Angleterre, Écosse, Pays de Galles, Hollande, Pays-Bas, les Pays-Bas, Tchéquie, République tchèque, Corée du Sud, Corée du Nord, Côte d'Ivoire, Russie, Émirats arabes unis",
    "es": "Estados Unidos, EE. UU., EEUU, Reino Unido, Gran Bretaña, Inglaterra, Escocia, Gales, Holanda, Países Bajos, los Países Bajos, República Checa, Chequia, Corea del Sur, Corea del Norte, Costa de Marfil, Rusia, Emiratos Árabes Unidos",
    "it": "Stati Uniti, Regno Unito, Gran Bretagna, Inghilterra, Scozia, Galles, Olanda, Paesi Bassi, Repubblica Ceca, Corea del Sud", "nl": "Verenigde Staten, Verenigd Koninkrijk, Engeland, Schotland, Holland, Tsjechië, Zuid-Korea",
    "pl": "Stany Zjednoczone, Wielka Brytania, Anglia, Szkocja, Holandia, Czechy, Korea Południowa", "pt": "Estados Unidos, Reino Unido, Inglaterra, Escócia, Holanda, Países Baixos, República Checa, Coreia do Sul",
}
# Parts of a country that are no part of its administration.
MORE_REGIONS = {
    "de": "Ostwestfalen, Ostwestfalen-Lippe, Nordhessen, Südhessen, Mittelhessen, Nordbayern, Südbaden, Nordbaden, Südniedersachsen, Westmünsterland, Mittelsachsen, Nordsachsen, Ostsachsen, Südthüringen, Nordthüringen, Vorpommern, Mecklenburg, Rheinhessen, Südpfalz, Westpfalz, Niederrhein, Ostholstein, Ruhrgebiet, Rheinland, Schwarzwald, Allgäu, Eifel, Harz, Emsland, Münsterland, Sauerland, Siegerland, Bergisches Land, Oberpfalz, Oberbayern, Niederbayern, Oberfranken, Mittelfranken, Unterfranken, Franken, Schwaben, Baden, "
          "Württemberg, Holstein, Schleswig, Lausitz, Erzgebirge, Vogtland, Uckermark, Altmark, Ostfriesland, Nordfriesland, Breisgau, Kraichgau, Odenwald, Taunus, Hunsrück, Westerwald, Rhön, Spessart, Hallertau, Salzkammergut, Pinzgau, "
          "Waldviertel, Weinviertel, Mostviertel, Innviertel, Südtirol, Nordtirol, Osttirol, Engadin, Berner Oberland, Emmental, Zürcher Oberland, Toskana, Provence, Bretagne, Normandie, Elsass, Lothringen, Andalusien, Katalonien, "
          "Baskenland, Lombardei, Schlesien, Pommern, Ostpreußen, Kalifornien, Norddeutschland, Süddeutschland, Ostdeutschland, Westdeutschland, Mitteldeutschland, Rhein-Main-Gebiet, Rhein-Neckar-Kreis, Bodenseekreis, Hochtaunuskreis, Ortenaukreis, "
          "Dithmarschen, Wendland, Kurpfalz, Oberlausitz, Niederlausitz, Markgräflerland, Chiemgau, Lippe, Weserbergland, Lüneburger Heide, Rheingau, Wetterau, Hohenlohe, Bergstraße, Havelland, Fläming, Prignitz, Spreewald, "
          "Teutoburger Wald, Bayerischer Wald, Thüringer Wald, Schwäbische Alb, Fränkische Schweiz, Sächsische Schweiz, Appenzellerland, Oberwallis, Berner Jura, Wienerwald, Zillertal, Montafon, Brabant, Nordbrabant, Flandern, Wallonien, "
          "Friesland, Piemont, Umbrien, Ligurien, Apulien, Venetien, Kampanien, Sizilien, Sardinien, Korsika, Kreta, Mallorca, Burgund, Savoyen, Galizien, Böhmen, Mähren, Masuren, Siebenbürgen, Jütland, Seeland, Lappland, Anatolien, "
          "Kaukasus, Sibirien",
    "en": "Midlands, the Midlands, East Midlands, West Midlands, Home Counties, East Anglia, Cotswolds, the Cotswolds, Lake District, Peak District, Highlands, the Highlands, Cornwall, Devon, Yorkshire, North Yorkshire, West Yorkshire, "
          "South Wales, North Wales, Ulster, Bay Area, the Bay Area, Silicon Valley, New England, Midwest, the Midwest, Pacific Northwest, Deep South, Southern California, Northern California, Upstate New York, Long Island, Bavaria, "
          "Saxony, Hesse, Lower Saxony, Tuscany, Lombardy, Brittany, Normandy, Andalusia, Catalonia, Tyrol, Styria, Carinthia, Ruhr area, Black Forest, West Country, North East England, South East England, Greater Manchester, Merseyside",
    "fr": "Provence, Bretagne, Normandie, Alsace, Lorraine, Bourgogne, Champagne, Auvergne, Limousin, Picardie, Pays basque, Côte d'Azur, Savoie, Île-de-France, Bavière, Toscane, Catalogne, Andalousie, Dordogne, Ardennes, Vendée",
    "es": "Andalucía, Cataluña, Galicia, País Vasco, La Mancha, Costa Brava, Costa del Sol, Levante, Baviera, Toscana, Bretaña, Normandía, Aragón, Extremadura, Asturias, Cantabria, La Rioja, Castilla, Patagonia, Pampa",
}
# Of Wikidata: islands and large regions, their other names, historic counties, ranges of mountains and peninsulas, and all kinds of regions that many write about.
REGION_FILES = ("reg", "rega", "regm", "regn")
NO_REGION = re.compile(r"\btime\b|time zone|zeit\b|zeitzone|olympic|olympisch|\(|[\d/,]", re.I)
# The towns of these are named more often than larger ones elsewhere.
KNOWN = set("DE AT CH FR BE NL LU IT ES PT GB IE DK SE NO FI IS PL CZ SK HU SI HR RS RO BG GR TR EE LV LT UA US CA AU NZ".split())
# Words of every day that are a village somewhere as well. As a village they say nothing.
EVERY_DAY = 40_000


def split(words):
    return [word.strip() for word in words.split(",") if word.strip()]


def geo():
    """Names of towns, regions and countries by language, `{ id: { language: [names] } }`, the preferred one first."""
    towns, countries, regions = {}, {}, {}
    for row in lines_of("cities500.zip"):
        # no quarters of a town, and no farms
        if row[7] not in ("PPLX", "PPLH", "PPLQ", "PPLW"):
            towns[row[0]] = {"name": row[1], "ascii": row[2], "country": row[8], "region": f"{row[8]}.{row[10]}", "people": int(row[14] or 0)}
    with open(at("countryInfo.txt"), encoding="utf8") as file:
        for line in file:
            if not line.startswith("#"):
                row = line.rstrip("\n").split("\t")
                countries[row[16]] = {"name": row[4], "country": row[0], "people": int(row[7] or 0)}
    for name, most in (("admin1.txt", None), ("admin2.txt", {"DE", "CH", "FR", "ES", "IT", "GB", "US", "NL", "BE", "PT", "IE"})):
        with open(at(name), encoding="utf8") as file:
            for line in file:
                code, title, ascii_, id_ = line.rstrip("\n").split("\t")
                if most is None or code.split(".")[0] in most:
                    regions[id_] = {"name": title, "ascii": ascii_, "country": code.split(".")[0], "level": 1 if most is None else 2}
    for country in "DE AT CH FR ES IT GB NL BE PL CZ SE DK HR PT US".split():
        for row in lines_of(f"reg_{country}.zip", f"{country}.txt"):
            # an island or a mountain only if several languages have a name for it
            if row[7] in ("RGN", "RGNE", "RGNH", "RGNL", "ADM1H", "ADM2H") or row[7] in ("ISL", "ISLS", "MTS", "PEN") and row[3].count(",") >= 5:
                regions.setdefault(row[0], {"name": row[1], "ascii": row[2], "country": country, "level": 3})
    names = collections.defaultdict(lambda: collections.defaultdict(list))
    for row in lines_of("alternateNamesV2.zip", "alternateNamesV2.txt"):
        id_, language, name = row[1:4]
        if language not in ALL and language != "abbr" or not (id_ in towns or id_ in countries or id_ in regions) or not LATIN.match(name) or len(name) < 2:
            continue
        preferred, short, colloquial, historic = [flag == "1" for flag in (row[4:8] + [""] * 4)[:4]]
        if (historic or colloquial) and id_ not in regions or (language == "abbr" and id_ not in countries):
            continue
        names[id_][language].insert(0 if preferred and not short else len(names[id_][language]), name)
    return towns, countries, regions, names


def make_lists(every_day):
    towns, countries, regions, names = geo()
    lists = {name: set() for name in ("town", "place", "country", "region", "firm", "organisation", "job")}
    shown = {"town": {}, "country": {}, "region": {}}

    def written(id_, one):
        return {one["name"], one.get("ascii", one["name"]), *(name for of_language in names[id_].values() for name in of_language)}

    country_of = {one["country"]: id_ for id_, one in countries.items()}
    for id_, one in countries.items():
        lists["country"].update(map(phrase, written(id_, one)))
    for words in MORE_COUNTRIES.values():
        lists["country"].update(map(phrase, split(words)))
    for id_, one in regions.items():
        lists["region"].update(phrase(name) for name in written(id_, one) if LATIN.match(name))
        # `Kreis Unna` and `Unna`, `Cook County` and `Cook`: with its word alone it is one
        for name in written(id_, one):
            bare = re.sub(r"^(?:Landkreis|Kreis|Regierungsbezirk|Province of|Provincia di|Provincia de|Canton of|Kanton|State of|Département de la|Département de l'|Département du|Département de) ?| (?:Province|Region|District|Oblast|Prefecture)$", "", name)
            if one["level"] == 1 and bare != name and len(bare) > 3:
                lists["region"].add(phrase(bare))
    for words in MORE_REGIONS.values():
        lists["region"].update(map(phrase, split(words)))
    # `im Bayerischen Wald`, `aus den Niederlanden`: a German name bends
    for language, kind in (("de", "region"), ("de", "country")):
        for name in {name for id_ in (regions if kind == "region" else countries) for name in names[id_][language]} | set(split(MORE_REGIONS["de"] if kind == "region" else MORE_COUNTRIES["de"])):
            bent = re.sub(r"^(\w{3,}?)(?:es|er|e) (?=[A-ZÄÖÜ])", r"\1en ", name) if " " in name else re.sub(r"^((?:Niederland|Philippin|Seychell|Komor|Malediv|Kapverd|Bermuda|Färöer|Azor|Kanar|Balear)\w*e)$", r"\1n", name)
            if bent != name:
                lists[kind].add(phrase(bent))
    for id_, one in towns.items():
        many = "town" if one["people"] >= 50_000 else "place"
        lists[many].update(phrase(name) for name in written(id_, one) if LATIN.match(name))
    for country in ("DE", "AT", "CH", "FR", "ES", "IT", "NL", "BE", "PL", "GB", "US"):
        for row in lines_of(f"geo_{country}.zip", f"{country}.txt"):
            name = re.sub(r"\s*(?:,.*|\(.*\)|\d+)$", "", row[2])
            # `Paris La Défense` and the name of a large customer of the post are no town
            if len(name) > 2 and len(name.split(" ")) <= 4 and not re.search(r"\d|cedex", name, re.I):
                lists["place"].add(phrase(name))
    # a village that is a word of every day says nothing: `Of`, `Essen` stays, since many people live there
    lists["place"] = {name for name in lists["place"] if name not in every_day and len(name) > 2} - lists["town"]

    for language in ALL:
        for name in jobs_of(language):
            lists["job"].add(phrase(name))
    organisations = collections.Counter()
    for file in sorted(os.listdir(DOWNLOADS)):
        if file.startswith("org"):
            for name, many in tsv(file):
                if LATIN.match(name) and 1 < len(name) < 60 and "(" not in name and len(WORD.findall(name)) <= 6:
                    organisations[name] = max(organisations[name], many)
    for name in [name for name in organisations if phrase(name) in NO_ORGANISATION]:
        del organisations[name]
    lists["organisation"].update(phrase(name) for name, many in organisations.items() if many >= 4 and (" " in name or phrase(name) not in every_day))
    # those that many people know: the name alone says it
    lists["firm"].update(phrase(name) for name, many in organisations.items() if many >= 22 and (" " in name or phrase(name) not in every_day))
    for language in (*ALL, "mul"):
        for file in (f"{kind}_{language}.tsv" for kind in REGION_FILES if os.path.exists(at(f"{kind}_{language}.tsv"))):
            for name, _ in tsv(file):
                if NO_REGION.search(name):
                    continue
                if LATIN.match(name) and len(name) > 3 and len(WORD.findall(name)) <= 4 and phrase(name) not in every_day and phrase(name) not in lists["country"]:
                    lists["region"].add(re.sub(r"^(?:the|la|le|les|el|los|las|il|die|der|das) ", "", phrase(name)))

    for language in LANGUAGES:
        def best(id_, one, by=language):
            return (names[id_][by] or [one["name"]])[0]
        near = {"de": {"DE", "AT", "CH"}, "en": {"GB", "US", "IE", "CA", "AU", "NZ"}, "fr": {"FR", "BE", "CH", "CA"}, "es": {"ES", "MX", "AR", "CO", "CL", "PE"}}[language]
        weights = sorted(((one["people"] * (100 if one["country"] in near else 12 if one["country"] in KNOWN else 1), best(id_, one)) for id_, one in towns.items() if LATIN.match(best(id_, one))), reverse=True)
        shown["town"][language] = list(dict.fromkeys(name for _, name in weights[:14_000] if len(name) > 2))
        of_countries = sorted(((one["people"] * (8 if one["country"] in near else 1), best(id_, one)) for id_, one in countries.items() if one["people"] > 20_000), reverse=True)
        shown["country"][language] = list(dict.fromkeys([*(name for _, name in of_countries), *split(MORE_COUNTRIES[language]) * 1]))
        close, far = [], []
        for id_, one in regions.items():
            name = best(id_, one)
            if one["level"] == 1 and one["country"] in countries_with_regions(near) and LATIN.match(name) or one["level"] == 2 and one["country"] in near & {"DE", "CH", "GB", "US", "ES", "FR"} and random.random() < 0.25:
                (close if one["country"] in near and one["level"] == 1 else far).append(name)
        random.shuffle(far)
        # and those that people everywhere have heard of
        known = [(many, re.sub(r"^(?:the|la|le|les|el|los|las) ", "", name)) for kind in ("regm", "regn", "reg") if os.path.exists(at(f"{kind}_{language}.tsv")) for name, many in tsv(f"{kind}_{language}.tsv")
                 if many >= 30 and LATIN.match(name) and not NO_REGION.search(name) and len(name) > 3 and len(name.split(" ")) <= 3 and phrase(name) not in lists["country"] | lists["town"] | every_day]
        shown["region"][language] = list(dict.fromkeys([*close, *split(MORE_REGIONS[language]), *(name for _, name in sorted(known, reverse=True)[:900]), *far]))
    # the ones that many write about first
    everywhere = lists["town"] | lists["country"] | lists["region"] | every_day
    shown["organisation"] = [name for name, many in organisations.most_common(16_000) if name != name.lower() and 3 <= len(name) < 40 and phrase(name) not in everywhere]
    # `Bosch hat angerufen`: nothing but the name says that it is a firm, so there are enough of them, from countries where people know them
    shown["firm"] = {}
    for language, of in {"de": ("Q183", "Q40", "Q39"), "en": ("Q145", "Q30"), "fr": (), "es": ()}.items():
        near = collections.Counter()
        for file in [name for name in sorted(os.listdir(DOWNLOADS)) if any(name.startswith(f"org5_{country}") for country in of) or name.startswith(f"org2_{language}") and not of]:
            for name, many in tsv(file):
                if LATIN.match(name) and re.fullmatch(r"[^\s\d.]{3,22}", name) and name != name.lower() and phrase(name) not in everywhere and phrase(name) not in NO_ORGANISATION:
                    near[name] = max(near[name], many)
        shown["firm"][language] = [name for name, _ in near.most_common(2_500)]
    shown["job"] = {language: [name for name in jobs_of(language, 4) if len(name) > 3] for language in LANGUAGES}
    big = {phrase(name) for id_, one in towns.items() if one["people"] > 400_000 for name in written(id_, one)}
    for language in LANGUAGES:
        # `Kent` in a sentence about a town would teach that Kent is one
        known = {phrase(name) for name in shown["region"][language][:400]}
        shown["town"][language] = [name for name in shown["town"][language] if phrase(name) not in known or phrase(name) in big]
    # which regions are also a town, which countries also a region
    print({name: len(words) for name, words in lists.items()}, {name: {k: len(v) for k, v in of.items()} if isinstance(of, dict) else len(of) for name, of in shown.items()}, len(country_of), flush=True)
    return lists, shown


# Days, months and small words that a firm, a paper or a band is called as well.
NO_ORGANISATION = set("montag dienstag mittwoch donnerstag freitag samstag sonntag monday tuesday wednesday thursday friday saturday sunday lundi mardi mercredi jeudi vendredi samedi dimanche lunes martes miercoles jueves viernes sabado domingo "
                      "januar februar marz april mai juni juli august september oktober november dezember january february march may june july october december usa bad test neu new europa europe amerika america asien asia afrika africa".split())
# What Wikidata calls an occupation and nobody writes on a card.
NO_JOB = set("user users nutzer benutzer usuario user utilisateur official person member mitglied frau mann child kind baby gast guest owner besitzer eigentumer translation ubersetzung mother mutter father vater wife husband partner friend freund "
             "customer kunde client cliente tenant mieter caller leader follower fan reader leser hacker victim opfer witness zeuge prisoner beggar bettler author of preface titulaire titular titolare inhaber holder position holder amtsinhaber "
             "sie er ich es do go pope papst god gott king queen konig konigin prince princess prinz prinzessin emperor kaiser saint host agent agente agentin assistant driver treiber leiter".split()) - {"agent", "agentin", "assistant", "driver", "leiter"}


def jobs_of(language, most=5):
    """Names of jobs, without `Minister of Justice of Belgium`."""
    found = []
    for kind in ("job", "jobf", "joba", "job2", "job2f", "job2a", "job3"):
        for name, many in tsv(f"{kind}_{language}.tsv"):
            if kind == "job3" and (many < 12 or len(name.split(" ")) > 2):
                continue
            if 1 <= len(WORD.findall(name)) <= most and LATIN.match(name) and len(name) > 2 and not re.search(r"[\d(),:/]", name) and phrase(name) not in NO_JOB and not re.match(r"^(?:list|liste|lista|author of|autor d)", name, re.I):
                found.append(name)
    return list(dict.fromkeys(found))


def countries_with_regions(near):
    return near | {"DE", "AT", "CH", "US", "GB", "FR", "ES", "IT", "CA", "AU", "NL", "BE", "PL", "BR", "MX", "IN", "JP", "CN"}


def tsv(name):
    with open(at(name), encoding="utf8") as file:
        for line in file.read().split("\n")[1:]:
            match = re.match(r'^"(.*)"(?:@[\w-]+)?(?:\t(\d+))?$', line)
            if match:
                yield match[1].replace('\\"', '"'), int(match[2] or 0)


# --- the texts ---------------------------------------------------------------------------------------------------------------------------


def as_javascript_counts(text):
    """An emoji has the length 2 in JavaScript, and 1 here."""
    if text["text"].isascii():
        return text
    before = [0]
    for letter in text["text"]:
        before.append(before[-1] + (2 if ord(letter) > 0xFFFF else 1))
    return {**text, "spans": [[before[min(start, len(before) - 1)], before[min(end, len(before) - 1)], label] for start, end, label in text["spans"]]}


def write_texts(name, texts):
    count = 0
    with open(os.path.join(MADE, f"{name}.jsonl"), "w", encoding="utf8") as file:
        for text in map(as_javascript_counts, texts):
            file.write(json.dumps(text, ensure_ascii=False) + "\n")
            count += 1
    print(name, count, flush=True)


# What a span may be: one label, or several with a `|` where the source does not say which. `O`: none of ours.
TOWN, COUNTRY, REGION, ORGANISATION, JOB, PERSON = "TWN", "CTY", "REG", "ORG", "JOB", "PER"


def place_labels(name, lists):
    """Which kinds of a place this name can be, from the lists alone."""
    words = phrase(name)
    bare = re.sub(r"^(?:the|die|der|das|le|la|les|los|las|el|il|i) ", "", words)
    found = []
    is_in = lambda which: words in lists[which] or bare in lists[which]  # noqa: E731
    if is_in("country"):
        found.append(COUNTRY)
    if is_in("region"):
        found.append(REGION)
    # of a country only the few towns that are called so too: `Luxemburg`, `Panama`
    if is_in("town") and not (COUNTRY in found and bare not in {"luxemburg", "luxembourg", "singapur", "singapore", "monaco", "panama", "mexico", "kuwait", "dschibuti", "djibouti", "san marino", "guatemala"}):
        found.append(TOWN)
    if not found and is_in("place"):
        found.append(TOWN)
    return found


def wiki(language, part, most, lists):
    rows = pq.read_table(at(f"wiki_{language}_{part}.parquet"), columns=["words", "ner_tags"]).to_pylist()
    kinds = {1: "LOC", 2: PERSON, 3: "MISC", 4: ORGANISATION}
    for row in random.sample(rows, min(most, len(rows))):
        text, spans = "", []
        for word, tag in zip(row["words"], row["ner_tags"]):
            if text and not re.match(r"^[.,;:!?)\]]", word) and not text.endswith(("(", "[")):
                text += " "
            start = len(text)
            text += word
            if tag:
                if spans and spans[-1][2] == kinds[tag] and start - spans[-1][1] <= 1:
                    spans[-1][1] = len(text)
                else:
                    spans.append([start, len(text), kinds[tag]])
        for span in spans:
            if span[2] == "LOC":
                # a river, a mountain and a street are places too, and none of ours
                span[2] = "|".join(place_labels(text[span[0]:span[1]], lists)) or "O|TWN|REG"
            elif span[2] == "MISC":
                span[2] = "O"
        yield {"src": "wiki", "lang": language, "text": text, "spans": spans}


def nemotron(name, first, last, lists):
    rows = pq.read_table(at(f"nemotron_{name}.parquet"), columns=["text", "spans"]).slice(first, last - first).to_pylist()
    known = {"city": TOWN, "state": REGION, "county": REGION, "country": COUNTRY, "company_name": ORGANISATION, "occupation": JOB, "first_name": PERSON, "last_name": PERSON}
    for row in rows:
        spans = []
        for span in ast.literal_eval(row["spans"]):
            label = known.get(span["label"])
            if label is None:
                # an address holds its town, and the source does not say where
                if span["label"] not in ("street_address",):
                    spans.append([span["start"], span["end"], "O"])
                continue
            words = row["text"][span["start"]:span["end"]]
            if label == COUNTRY and phrase(words) not in lists["country"]:
                label = "O"
            elif label == TOWN and place_labels(words, lists) == []:
                label = "O|TWN"
            elif label == JOB:
                last_word = phrase(words).split(" ")[-1]
                singular = re.sub(r"(?:(?<=ss)es|(?<=[^s])s)$", "", last_word)
                if not {last_word, singular} & lists["job"] and phrase(words) not in lists["job"]:
                    label = "O|JOB"
            spans.append([span["start"], span["end"], label])
        yield {"src": "nemo", "lang": "en", "text": row["text"], "spans": spans}


SMALL_WORDS = {
    "de": "der die das und ist nicht mit für von den dem ein eine wir sie auf bitte werden wurde", "en": "the and is of to for with that this on please your we was are",
    "fr": "le la les des et est une pour dans du vous nous sur avec au par", "es": "el los las que en una por con para del se su como ha es", "it": "il di che della sono per gli con del nel alla dei è",
    "pt": "o os que uma não com do da em para foi ao são você", "nl": "de het een van en is voor met niet op zijn wij u te", "pl": "i w na z do nie się jest oraz dla od",
    "sv": "och att det som är en på för med av till har inte", "ro": "și de la în cu pentru este din să", "da": "og at det er en på for med af til har ikke den", "cs": "a v na je se že pro do s", "tr": "ve bir bu için ile da de", "fi": "ja on ei että se oli",
}
SMALL_WORDS = {language: set(words.split()) for language, words in SMALL_WORDS.items()}


def language_of(text):
    if re.search(r"[\u0370-\u1fff\u3040-\uffff]", text):
        return None
    words = re.findall(r"\w+", text.lower())
    found = {language: sum(word in small for word in words) for language, small in SMALL_WORDS.items()}
    best = max(found, key=found.get)
    return best if found[best] > 0 and list(found.values()).count(found[best]) == 1 else None


def nym(part, lists):
    known = {"CITY": TOWN, "STATE": REGION, "COUNTRY": COUNTRY, "COMPANY_NAME": ORGANISATION, "GIVEN_NAME": PERSON, "SURNAME": PERSON}
    with open(at(f"nym_{part}.jsonl"), encoding="utf8") as file:
        for line in file:
            row = json.loads(line)
            language = language_of(row["text"])
            if language not in ALL:
                continue
            spans = []
            for span in row["entities"]:
                label = known.get(span["label"], "O")
                # what it calls a state is often a district of a town
                if label == REGION and "region" and phrase(row["text"][span["start"]:span["end"]]) not in lists["region"]:
                    label = "REG|TWN"
                spans.append([span["start"], span["end"], label])
            yield {"src": "nym", "lang": language, "text": row["text"], "spans": spans}


def make_texts(lists):
    for language in LANGUAGES:
        write_texts(f"wiki_test_{language}", wiki(language, "test", 2_000, lists))
        write_texts(f"wiki_train_{language}", wiki(language, "train", 45_000, lists))
    for language in OTHERS:
        write_texts(f"wiki_train_{language}", wiki(language, "train", 9_000, lists))
    tests = list(nym("test", lists))
    for language in LANGUAGES:
        write_texts(f"nym_test_{language}", [text for text in tests if text["lang"] == language][:1_500])
    write_texts("nym_train", nym("train", lists))
    write_texts("nemo_test", nemotron("test", 0, 1_500, lists))
    write_texts("nemo_train", nemotron("train", 0, 45_000, lists))


def words_of_every_day():
    """Of each language the words that its encyclopedia writes small and those that it writes with a capital, the most frequent first."""
    small, large, named = {}, {}, {}
    for language in ALL:
        small[language], large[language], named[language] = collections.Counter(), collections.Counter(), collections.Counter()
        for row in pq.read_table(at(f"wiki_{language}_train.parquet"), columns=["words", "ner_tags"]).to_pylist():
            for word, tag in zip(row["words"][1:], row["ner_tags"][1:]):
                if word.isalpha():
                    (named if tag else small if word[:1].islower() else large)[language][word] += 1
    of_all = collections.Counter()
    for language in ALL:
        for word, many in small[language].items():
            of_all[plain(word)] += many
    capital = collections.Counter(plain(word) for language in ALL for word in large[language].elements())
    return {word for word, many in of_all.most_common(EVERY_DAY) if many > 2 and many > capital[word] * 0.2}, small, large, named


random.seed(7)
every_day, small, large, named = words_of_every_day()
lists, shown = make_lists(every_day)
def words_of_nothing(counter, most):
    """Words that are nothing of the lists, for the places where nothing of ours stands."""
    return [word for word, many in counter.most_common(80_000) if many > 3 and len(word) > 3 and not any(plain(word) in lists[name] for name in lists)][:most]


# only German writes a noun with a capital; elsewhere the other words do
shown["nouns"] = {language: words_of_nothing(large["de"] if language == "de" else small[language], 9_000) for language in LANGUAGES}
shown["small"] = {language: words_of_nothing(small[language], 6_000) for language in LANGUAGES}


def words_in_two_senses(language, which):
    """`Essen`, `Regen`, `reading`: words of every day that a list holds as well, the most frequent first. German writes `Karlsruhe` as it writes a noun."""
    counter = large["de"] if language == "de" else small[language]
    return [word for word, many in counter.most_common(60_000) if many > 7 and len(word) > 2 and many > named[language][word] * (1.5 if language == "de" else 0.3) and any(plain(word) in lists[name] for name in which)][:1_200]


shown["places_twice"] = {language: words_in_two_senses(language, ("town", "place", "country", "region")) for language in LANGUAGES}
shown["firms_twice"] = {language: words_in_two_senses(language, ("firm", "organisation")) for language in LANGUAGES}
print("twice", {name: {language: (len(words), words[:12]) for language, words in shown[name].items()} for name in ("places_twice", "firms_twice")})
people = collections.Counter()
with open(at("nym_train.jsonl"), encoding="utf8") as file:
    for line in file:
        for span in (row := json.loads(line))["entities"]:
            if span["label"] in ("GIVEN_NAME", "SURNAME"):
                name = row["text"][span["start"]:span["end"]]
                if re.fullmatch(r"[A-ZÀ-Ž][a-zß-ž]+(?:-[A-ZÀ-Ž][a-zß-ž]+)?", name):
                    people[(span["label"], name)] += 1
shown["first"] = [name for (label, name), many in people.most_common() if label == "GIVEN_NAME" and many > 2]
shown["family"] = [name for (label, name), many in people.most_common() if label == "SURNAME" and many > 2]
print("people", len(shown["first"]), len(shown["family"]))
with open(os.path.join(MADE, "lists.json"), "w", encoding="utf8") as file:
    json.dump({name: sorted(words) for name, words in lists.items()}, file, ensure_ascii=False)
with open(os.path.join(MADE, "sources.json"), "w", encoding="utf8") as file:
    json.dump(shown, file, ensure_ascii=False)
random.seed(11)
make_texts(lists)

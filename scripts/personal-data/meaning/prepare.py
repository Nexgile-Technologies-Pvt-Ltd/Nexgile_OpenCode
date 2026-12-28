"""Makes the texts and the lists that train.ts learns the small model from (SAF-3, docs/adr/0038).

Not part of the product and of no build. It needs pyarrow, and the files below in one folder. It never loads them itself.

    python -I scripts/personal-data/meaning/prepare.py <folder with the downloads> <empty folder for what it makes>
    bun scripts/personal-data/meaning/train.ts <that folder>

What has to be in the first folder, from where, and under which licence (all looked at on 28 December 2026):

    wiki_<l>_train.parquet, wiki_<l>_test.parquet   https://huggingface.co/datasets/mnaguib/WikiNER, CC BY 4.0; de, en, fr, es with their
                                                    tests, it, nl, pl, pt without
    gretel_<L>_train.parquet, gretel_<L>_test.parquet  https://huggingface.co/datasets/gretelai/synthetic_pii_finance_multilingual,
                                                    Apache-2.0; English, German, France and Spanish; made up by a model
    nym_train.jsonl, nym_test.jsonl                 https://huggingface.co/datasets/Wismut/nym-pii-multilingual-data, MIT; made up
    nemotron_test.parquet                           https://huggingface.co/datasets/nvidia/Nemotron-PII, CC BY 4.0; made up
    geo_<C>.zip for DE AT CH GB US FR ES            https://download.geonames.org/export/zip/<C>.zip, CC BY 4.0
    first.tsv, sur.tsv                              https://query.wikidata.org, CC0: how many people bear a given name (wdt:P735) or a family
                                                    name (wdt:P734), one line `"Anna"@de<TAB>1234` for each name; names only, no people
    wp/<l>.parquet for de en fr es                  https://huggingface.co/datasets/wikimedia/wikipedia (20231101, one part of each), CC BY-SA:
                                                    only how often a word is written small is taken from it
    tat_<l>.bz2 for deu eng fra spa                 https://downloads.tatoeba.org/exports/per_language/, CC BY 2.0 FR: the same

No line of these texts gets into the repository or into the model file. The model holds numbers, and which words are often names, family names
or words without a name, as bits that no word can be read out of.
"""

import ast
import bz2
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
GRETEL = {"English": "en", "France": "fr", "German": "de", "Spanish": "es"}
WORD = re.compile(r"[^\W\d_]+(?:['’-][^\W\d_]+)*")

# What the sources call it, and what the model learns. Everything else is `X`: something is there, and none of ours.
LABELS = {
    "PER": {"name", "first_name", "last_name", "GIVEN_NAME", "SURNAME", "PERSON", "person"},
    "ADR": {"street_address", "address", "STREET_ADDRESS", "STREET_NAME", "BUILDING_NUMBER", "SECONDARY_ADDRESS", "ZIP_CODE", "postcode",
            "building_number", "street_name", "secondary_address"},
    "LOC": {"CITY", "STATE", "COUNTRY", "city", "state", "country", "county"},
    "ORG": {"company", "COMPANY_NAME", "company_name"},
    "USR": {"user_name", "USERNAME"},
    "DOB": {"date_of_birth", "DATE_OF_BIRTH"},
}
LABEL_OF = {theirs: ours for ours, all_theirs in LABELS.items() for theirs in all_theirs}

# Which language a text of `nym` is in: the one of whose small words it has the most.
SMALL_WORDS = {
    "de": "der die das und ist nicht mit für von den dem ein eine wir sie auf bitte werden wurde",
    "en": "the and is of to for with that this on please your we was are",
    "fr": "le la les des et est une pour dans du vous nous sur avec au par",
    "es": "el los las que en una por con para del se su como ha es",
    "it": "il di che della sono per gli con del nel alla dei è",
    "pt": "o os que uma não com do da em para foi ao são você",
    "nl": "de het een van en is voor met niet op zijn wij u te",
    "sv": "och att det som är en på för med av till har inte",
    "pl": "i w na z do nie się jest oraz dla od",
    "ro": "și de la în cu pentru este din să",
    "da": "og at det er en på for med af til har ikke den",
    "cs": "a v na je se že pro do s",
    "tr": "ve bir bu için ile da de",
    "fi": "ja on ei että se oli",
}
SMALL_WORDS = {language: set(words.split()) for language, words in SMALL_WORDS.items()}

# Behind these a large word in the middle of a German sentence is a noun, and seldom a name.
GERMAN_ARTICLES = set(
    "der die das dem den des ein eine einen einem einer eines kein keine keinen keiner keinem mein meine meinen meiner meinem dein deine "
    "sein seine seinen seiner seinem ihr ihre ihren ihrer ihrem unser unsere unseren unserer zum zur im am vom beim ins jede jeder jedes "
    "jeden diese dieser dieses diesen diesem alle viele mehrere neue neuen".split())

# Parts of names that are words as well. The rules know them, so no list says anything about them.
PARTS = {"von", "van", "de", "der", "den", "di", "da", "del", "la", "le", "du", "dos", "el", "al", "bin", "ibn", "ter", "ten", "und", "of",
         "the", "and", "y", "e"}


def plain(word):
    """As `plainOf` in features.ts writes a word: small, and without accents."""
    letters = (c for c in unicodedata.normalize("NFD", word) if not unicodedata.category(c).startswith("M"))
    return "".join(letters).replace("ß", "ss").lower()


def at(name):
    return os.path.join(DOWNLOADS, name)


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


# --- the texts ---------------------------------------------------------------------------------------------------------------------------


def language_of(text):
    if re.search(r"[\u0370-\u1fff\u3040-\uffff]", text):
        return None
    words = re.findall(r"\w+", text.lower())
    found = {language: sum(word in small for word in words) for language, small in SMALL_WORDS.items()}
    best = max(found, key=found.get)
    return best if found[best] > 0 and list(found.values()).count(found[best]) == 1 else None


def with_our_labels(spans):
    return [[span["start"], span["end"], LABEL_OF.get(span["label"], "X")] for span in spans]


def wiki_rows(language, part):
    return pq.read_table(at(f"wiki_{language}_{part}.parquet"), columns=["words", "ner_tags"]).to_pylist()


def wiki(language, part, most):
    rows = wiki_rows(language, part)
    labels = {1: "LOC", 2: "PER", 3: "MISC", 4: "ORG"}
    for row in random.sample(rows, min(most, len(rows))):
        text, spans = "", []
        for word, tag in zip(row["words"], row["ner_tags"]):
            if text and not re.match(r"^[.,;:!?)\]]", word) and not text.endswith(("(", "[")):
                text += " "
            start = len(text)
            text += word
            if tag:
                if spans and spans[-1][2] == labels[tag] and start - spans[-1][1] <= 1:
                    spans[-1][1] = len(text)
                else:
                    spans.append([start, len(text), labels[tag]])
        yield {"src": "wiki", "lang": language, "text": text, "spans": spans}


def gretel(theirs, part):
    for row in pq.read_table(at(f"gretel_{theirs}_{part}.parquet")).to_pylist():
        spans = json.loads(row["pii_spans"]) if isinstance(row["pii_spans"], str) else row["pii_spans"]
        yield {"src": "gretel", "lang": GRETEL[theirs], "text": row["generated_text"], "spans": with_our_labels(spans)}


def nym(part):
    with open(at(f"nym_{part}.jsonl"), encoding="utf8") as file:
        for line in file:
            row = json.loads(line)
            language = language_of(row["text"])
            if language in LANGUAGES or language in OTHERS:
                yield {"src": "nym", "lang": language, "text": row["text"], "spans": with_our_labels(row["entities"])}


def nemotron(first, last):
    rows = pq.read_table(at("nemotron_test.parquet"), columns=["text", "spans"]).slice(first, last - first).to_pylist()
    for row in rows:
        yield {"src": "nemo", "lang": "en", "text": row["text"], "spans": with_our_labels(ast.literal_eval(row["spans"]))}


def make_texts():
    for theirs, language in GRETEL.items():
        write_texts(f"gretel_test_{language}", list(gretel(theirs, "test"))[:600])
        write_texts(f"gretel_train_{language}", gretel(theirs, "train"))
    for language in LANGUAGES:
        write_texts(f"wiki_test_{language}", wiki(language, "test", 2_000))
        write_texts(f"wiki_train_{language}", wiki(language, "train", 45_000))
    for language in OTHERS:
        write_texts(f"wiki_train_{language}", wiki(language, "train", 9_000))
    tests = list(nym("test"))
    for language in LANGUAGES:
        write_texts(f"nym_test_{language}", [text for text in tests if text["lang"] == language][:1_500])
    write_texts("nym_train", nym("train"))
    write_texts("nemo_test", nemotron(0, 1_500))
    write_texts("nemo_train", nemotron(10_000, 40_000))


# --- the lists ---------------------------------------------------------------------------------------------------------------------------


def names_of(name):
    """`(name, how many people bear it)`, the most frequent first."""
    with open(at(f"{name}.tsv"), encoding="utf8") as file:
        for line in file.read().split("\n")[1:]:
            match = re.match(r'^"(.*)"(?:@[\w-]+)?\t(\d+)$', line)
            if match:
                yield match[1], int(match[2])


def bearers_of(name):
    latin = re.compile(r"^[A-Za-zÀ-ɏḀ-ỿ][A-Za-zÀ-ɏḀ-ỿ'’-]+$")
    bearers = collections.Counter()
    for whole, count in names_of(name):
        for part in whole.split(" "):
            if latin.match(part) and len(part) > 1:
                bearers[plain(part)] += count
    return bearers


def small_words_and_nouns(texts, language):
    """How often each word is written small, and in German how often it is a noun behind an article."""
    small, nouns = collections.Counter(), collections.Counter()
    for text in texts:
        before = ""
        for match in WORD.finditer(text):
            word = match[0]
            if word[0].islower():
                small[plain(word)] += 1
            elif language == "de" and before in GERMAN_ARTICLES and not word.isupper():
                nouns[plain(word)] += 1
            before = word if word[0].islower() else ""
    return small, nouns


def articles(language, most=90_000_000):
    read = 0
    for batch in pq.ParquetFile(at(f"wp/{language}.parquet")).iter_batches(500, columns=["text"]):
        for text in batch.column(0).to_pylist():
            yield text[:4_000]
            read += len(text[:4_000])
        if read > most:
            return


def sentences(language):
    with bz2.open(at(f"tat_{dict(de='deu', en='eng', fr='fra', es='spa')[language]}.bz2"), "rt", encoding="utf8") as file:
        for line in file:
            yield line.rstrip("\n").split("\t")[-1]


def make_lists():
    first, family = bearers_of("first"), bearers_of("sur")

    # in the sentences of WikiNER somebody has said which words are people
    small, large, people = collections.Counter(), collections.Counter(), collections.Counter()
    for language in LANGUAGES + OTHERS:
        for row in wiki_rows(language, "train"):
            for i, (word, tag) in enumerate(zip(row["words"], row["ner_tags"])):
                if not WORD.fullmatch(word):
                    continue
                if tag == 2:
                    people[plain(word)] += 1
                elif word[0].islower() and tag == 0:
                    small[plain(word)] += 1
                elif i > 0 and tag == 0:
                    large[plain(word)] += 1

    words = {word for word, count in small.items() if count >= 4}
    how_often, nouns = collections.Counter(), collections.Counter()
    for language in LANGUAGES:
        in_articles, nouns_in_articles = small_words_and_nouns(articles(language), language)
        in_sentences, nouns_in_sentences = small_words_and_nouns(sentences(language), language)
        words |= {word for word, count in in_articles.items() if count >= 10 and len(word) > 1}
        words |= {word for word, count in in_sentences.items() if count >= 3 and len(word) > 1}
        for word, count in in_articles.items():
            how_often[word] = max(how_often[word], count)
        for word, count in in_sentences.items():
            how_often[word] = max(how_often[word], 8 * count)
        for word, count in nouns_in_articles.items():
            nouns[word] += count
        for word, count in nouns_in_sentences.items():
            nouns[word] += 4 * count

    # a word that many people are called by has to be a frequent word to count as one: `lange`, `klein`
    def least(word):
        if first[word] >= 150 or family[word] >= 150:
            return 200
        return 30 if first[word] >= 5 or family[word] >= 5 else 0

    words = {word for word in words if how_often[word] >= least(word)}
    written_large = {word for word, count in nouns.items() if count >= 8 and len(word) > 1 and count > people[word]}
    written_large |= {word for word, count in large.items() if count >= 4 and count > people[word] * 2 and word not in words}
    lists = {
        "firstOften": [word for word, count in first.items() if count >= 150 and word not in PARTS],
        "first": [word for word, count in first.items() if count >= 5 and word not in PARTS],
        "familyOften": [word for word, count in family.items() if count >= 150 and word not in PARTS],
        "family": [word for word, count in family.items() if count >= 5 and word not in PARTS],
        "small": sorted(words),
        "large": sorted(written_large),
    }
    with open(os.path.join(MADE, "lists.json"), "w", encoding="utf8") as file:
        json.dump(lists, file)
    print("lists", {name: len(words) for name, words in lists.items()}, flush=True)


# --- what the made-up texts of made-up-texts.ts are put together from ----------------------------------------------------------------------


def make_sources():
    def written(name):
        """Names as they are written, that at least eight people bear."""
        return [whole for whole, count in names_of(name) if count >= 8 and re.fullmatch(r"[A-ZÀ-Þ][a-zà-ÿ'’A-Z-]{2,}", whole)]

    words = {}
    for language in ("de", "en", "es", "fr"):
        counts = collections.Counter()
        for row in wiki_rows(language, "train"):
            for i, (word, tag) in enumerate(zip(row["words"], row["ner_tags"])):
                if tag == 0 and i > 0 and len(word) > 3 and word.isalpha() and (word[0].isupper() if language == "de" else word[0].islower()):
                    counts[word.lower()] += 1
        words[language] = [word for word, count in counts.items() if count >= 4]

    towns = {}
    for language, countries in {"de": ["DE", "AT", "CH"], "en": ["GB", "US"], "fr": ["FR", "CH"], "es": ["ES"]}.items():
        towns[language] = []
        for country in countries:
            with zipfile.ZipFile(at(f"geo_{country}.zip")) as archive:
                rows = [line.split("\t") for line in archive.read(f"{country}.txt").decode("utf8").split("\n") if line]
            random.shuffle(rows)
            for row in rows[:4_000]:
                code, town = row[1], row[2].split(",")[0]
                if country == "GB" and " " not in code:
                    code += " " + random.choice("123456789") + "".join(random.choice("ABDEFGHJLNPQRSTUWXYZ") for _ in "12")
                towns[language].append([code, f"{town}, {row[4]}" if country == "US" else town])

    family = written("sur")
    all_words = {word for of_language in words.values() for word in of_language}
    sources = {"first": written("first"), "family": family, "double": [name for name in family if name.lower() in all_words], "words": words, "towns": towns}
    with open(os.path.join(MADE, "sources.json"), "w", encoding="utf8") as file:
        json.dump(sources, file, ensure_ascii=False)
    print("sources", len(family), len(sources["double"]), {language: len(all_) for language, all_ in words.items()}, flush=True)


random.seed(7)
make_texts()
random.seed(3)
make_lists()
make_sources()

"""Says how hard a text is to read: long sentences, long words, and sentences in which nobody does anything.

  python scripts/measure.py < text      the text on the standard input
  python scripts/measure.py text.md     or in a file

It counts and names places. Whether the meaning is right, it cannot see.
"""
import re
import sys

LONG_SENTENCE = 25
# stands for a point that ends no sentence
DOT = "\u2024"
MONTHS = "Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember"
LONG_WORD = {"en": 13, "de": 20}
PASSIVE = {
    "en": re.compile(r"\b(?:is|are|was|were|be|been|being)\s+(?:\w+ly\s+)?\w+(?:ed|en)\b", re.IGNORECASE),
    "de": re.compile(r"\b(?:wird|werden|wurde|wurden|worden)\b[^.!?]*\bge\w+(?:t|en)\b", re.IGNORECASE),
}


def shown(sentence):
    return sentence.replace(DOT, ".")[:120] + ("…" if len(sentence) > 120 else "")


def main():
    if len(sys.argv) > 1:
        with open(sys.argv[1], encoding="utf-8") as file:
            text = file.read()
    else:
        text = sys.stdin.read()
    if not text.strip():
        sys.exit("There is no text.")
    language = "de" if len(re.findall(r"\b(?:der|die|das|und|ist|nicht|Sie|wir)\b", text)) > len(re.findall(r"\b(?:the|and|is|not|you|we|of|to)\b", text, re.IGNORECASE)) else "en"
    plain = re.sub(r"(?m)^\s*(?:#+|[-*]|\d+[.)])\s+", "", text)
    # a day such as "5. Juni", a number and a short form end no sentence
    plain = re.sub(rf"\b(\d{{1,2}})\.(?=\s*(?:{MONTHS})|\d)", rf"\g<1>{DOT}", plain)
    plain = re.sub(r"\b(z\. ?B|d\. ?h|e\.g|i\.e|Mr|Ms|Mrs|Dr|Nr|bzw|usw|ca)\.", lambda found: found.group(0).replace(".", DOT), plain)
    sentences = [one.strip() for one in re.split(r"(?<=[.!?:])\s+|\n+", plain) if re.search(r"\w", one)]
    lengths = [len(re.findall(rf"[\w'’{DOT}-]+", one)) for one in sentences]
    words = re.findall(r"[^\W\d_]+(?:-[^\W\d_]+)*", text)
    print(f"{len(sentences)} sentences, {sum(lengths)} words, {sum(lengths) / len(lengths):.1f} words in a sentence")
    long = [(length, one) for length, one in zip(lengths, sentences) if length > LONG_SENTENCE]
    print(f"{len(long)} sentences with more than {LONG_SENTENCE} words")
    for length, one in sorted(long, reverse=True)[:10]:
        print(f"  {length} words: {shown(one)}")
    heavy = sorted({word for word in words if len(word.split('-')[0]) >= LONG_WORD[language]}, key=lambda word: (-len(word), word))
    print(f"{len(heavy)} long words" + (f": {', '.join(heavy[:20])}" if heavy else ""))
    nobody = [one for one in sentences if PASSIVE[language].search(one)]
    print(f"{len(nobody)} sentences that may not say who does something")
    for one in nobody[:10]:
        print(f"  {shown(one)}")


main()

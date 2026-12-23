"""
Makes libreoffice.docx: what a reviewer sends back who opened the Word file of checkout.md in LibreOffice (SGN-3.3).

    bun ../../returned-files.ts sent.docx
    soffice --headless --norestore --accept='socket,host=127.0.0.1,port=2199;urp;' &
    python3 libreoffice.py sent.docx libreoffice.docx      (with LibreOffice's `uno` module)

It writes 20 comments, one of them resolved, an answer to a comment that was in the file, and tracked changes, with LibreOffice's own functions.
"""
import os
import sys
import time

import uno
from com.sun.star.beans import PropertyValue
from com.sun.star.util import DateTime


def value(name, v):
    p = PropertyValue()
    p.Name, p.Value = name, v
    return p


def office():
    local = uno.getComponentContext()
    resolver = local.ServiceManager.createInstanceWithContext("com.sun.star.bridge.UnoUrlResolver", local)
    for _ in range(60):
        try:
            context = resolver.resolve("uno:socket,host=127.0.0.1,port=2199;urp;StarOffice.ComponentContext")
            return context.ServiceManager.createInstanceWithContext("com.sun.star.frame.Desktop", context)
        except Exception:
            time.sleep(0.5)
    raise SystemExit("no LibreOffice answers on port 2199")


source, target = (os.path.abspath(p) for p in sys.argv[1:3])
desktop = office()
doc = desktop.loadComponentFromURL("file://" + source, "_blank", 0, (value("Hidden", True),))
minutes = iter(range(60))


def find(words, nth=1):
    search = doc.createSearchDescriptor()
    search.SearchString, search.SearchCaseSensitive = words, True
    found = doc.findFirst(search)
    for _ in range(nth - 1):
        found = doc.findNext(found.End, search)
    assert found is not None, words
    return found


def annotation(author, text, resolved=False):
    a = doc.createInstance("com.sun.star.text.textfield.Annotation")
    a.Author, a.Content, a.Resolved = author, text, resolved
    a.DateTimeValue = DateTime(0, 12, next(minutes), 9, 22, 12, 2026, False)
    return a


def comment(words, author, text, nth=1, to=None, **more):
    at = find(words, nth)
    if to:
        end = find(to)
        at = at.Text.createTextCursorByRange(at.Start)
        at.gotoRange(end.End, True)
    a = annotation(author, text, **more)
    at.Text.insertTextContent(at, a, True)


def answer(text, author, said):
    """Answers a comment that was in the file."""
    fields = doc.TextFields.createEnumeration()
    while fields.hasMoreElements():
        field = fields.nextElement()
        if field.supportsService("com.sun.star.text.textfield.Annotation") and field.Content == text:
            a = annotation(author, said)
            a.ParentName, a.ParaIdParent = field.Name, field.ParaId
            field.Anchor.Text.insertTextContent(field.Anchor.End, a, False)
            return
    raise SystemExit(f"no comment says {text}")


ANNA, LUIS = "Anna Schmidt", "Luis Pérez"
comment("Checkout", ANNA, "Which shop is this for?", nth=2)
comment("nobody has to make an account first", ANNA, "Our lawyers want an account for invoices.")
comment("customers we know", LUIS, "Who are they? Please say how long someone must be a customer.")
comment("PayPal opens in a window", ANNA, "Does this work on an iPhone?")
comment("14 days", ANNA, "We agreed on 30 days.")
comment("the tax", LUIS, "Of which country?")
comment("Limits", LUIS, "Finance changes these in January.")
comment("1 EUR", LUIS, "Too small for PayPal: the fee is 0.35 EUR.", nth=2)
comment("500 EUR", LUIS, "Can we say 1,000?", nth=1)
comment("Customers with three paid orders", ANNA, "Three in what time?")
comment("a message that names the limit", ANNA, "Please show me the text.", resolved=True)
comment("We show the day", LUIS, "The day is only known after the order is packed.")
comment("A parcel to an island", ANNA, "Which islands?", to="before the customer pays.")
comment("LAST_HOUR", LUIS, "On Saturdays it is 12.")
comment("30 seconds", ANNA, "That is long. 10?")
comment("three times", LUIS, "In one day, or ever?")
comment("innerhalb von 30 Tagen", ANNA, "Bitte „ab Erhalt der Ware“ ergänzen.")
comment("رقم البطاقة", LUIS, "Is this sentence right? I cannot read it.")
comment("カード番号", ANNA, "後で確認します。")
comment("a paper invoice", LUIS, "No. We stopped that in 2024.")

answer("Cards only, for now?", ANNA, "PayPal is a must for us.")

doc.RecordChanges = True
find("three times").String = "five times"
at = find("Orders placed on a Sunday")
at.Text.insertString(at.End, " or a holiday", False)
find(" The total never changes after the customer has confirmed it.").String = ""
at = find("names the limit.")
at.Text.insertControlCharacter(at.End, 0, False)
cursor = at.Text.createTextCursorByRange(find("names the limit.").End)
cursor.goRight(1, False)
cursor.Text.insertString(cursor, "A shop can set lower limits.", False)
doc.RecordChanges = False

doc.storeToURL("file://" + target, (value("FilterName", "MS Word 2007 XML"),))
doc.close(True)
try:
    desktop.terminate()
except Exception:
    pass

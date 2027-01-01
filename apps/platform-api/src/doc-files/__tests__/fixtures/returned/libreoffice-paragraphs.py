"""
Makes libreoffice-paragraphs.docx: what a reviewer sends back who changed in LibreOffice where paragraphs begin and end,
rows of a table, spaces, a line of the contents, and who wrote a footnote (#2498).

    bun ../../returned-files.ts sent.docx
    soffice --headless --norestore -env:UserInstallation=file:///tmp/reviewer --accept='socket,host=127.0.0.1,port=2199;urp;' &
    python3 libreoffice-paragraphs.py sent.docx libreoffice-paragraphs.docx      (with LibreOffice's `uno` module)

It presses what a person presses (`.uno:` commands), with "Record changes" on. It sets the name in the profile of that
LibreOffice, so give it one of its own, as above.
"""
import os
import sys
import time

import uno
from com.sun.star.beans import PropertyValue


def value(name, v):
    p = PropertyValue()
    p.Name, p.Value = name, v
    return p


def context():
    local = uno.getComponentContext()
    resolver = local.ServiceManager.createInstanceWithContext("com.sun.star.bridge.UnoUrlResolver", local)
    for _ in range(60):
        try:
            return resolver.resolve("uno:socket,host=127.0.0.1,port=2199;urp;StarOffice.ComponentContext")
        except Exception:
            time.sleep(0.5)
    raise SystemExit("no LibreOffice answers on port 2199")


source, target = (os.path.abspath(p) for p in sys.argv[1:3])
ctx = context()
service = lambda name: ctx.ServiceManager.createInstanceWithContext(name, ctx)
desktop, dispatcher = service("com.sun.star.frame.Desktop"), service("com.sun.star.frame.DispatchHelper")
doc = desktop.loadComponentFromURL("file://" + source, "_blank", 0, (value("Hidden", True),))


def i_am(first, last):
    data = service("com.sun.star.configuration.ConfigurationProvider").createInstanceWithArguments(
        "com.sun.star.configuration.ConfigurationUpdateAccess", (value("nodepath", "/org.openoffice.UserProfile/Data"),)
    )
    data.givenname, data.sn = first, last
    data.commitChanges()


def press(command, **arguments):
    dispatcher.executeDispatch(doc.CurrentController.Frame, ".uno:" + command, "", 0, tuple(value(k, v) for k, v in arguments.items()))


def find(words, nth=1):
    search = doc.createSearchDescriptor()
    search.SearchString, search.SearchCaseSensitive = words, True
    found = doc.findFirst(search)
    for _ in range(nth - 1):
        found = doc.findNext(found.End, search)
    assert found is not None, words
    return found


def before(words, nth=1):
    doc.CurrentController.ViewCursor.gotoRange(find(words, nth).Start, False)


def after(words, nth=1):
    doc.CurrentController.ViewCursor.gotoRange(find(words, nth).End, False)


def write(text):
    press("InsertText", Text=text)


def over(words, text, nth=1):
    doc.CurrentController.select(find(words, nth))
    write(text)


i_am("Anna", "Schmidt")
doc.RecordChanges = True
# in the contents, where the heading stands first
over("Delivery", "Shipping")
after("an invoice")
write(" or a bank transfer from Europe")
after("how to pay.")
press("InsertLinebreak")
after("14 days")
press("InsertFootnote")
write("From the day of the invoice.")
after("for customers")
press("Delete")
# two rows come, and one goes
table = doc.TextTables.getByIndex(0)
before("2,500 EUR")
press("InsertRowsAfter")
press("InsertRowsAfter")
for row, cells in ((4, ("Gift card", "5 EUR", "250 EUR", "Everyone")), (5, ("Cheque", "50 EUR", "", "Shops"))):
    for column, text in zip("ABCD", cells):
        if text:
            doc.CurrentController.ViewCursor.gotoRange(table.getCellByName(f"{column}{row}").End, False)
            write(text)
before("20 EUR")
press("DeleteRows")
# one paragraph becomes two, with a sentence more, and two become one
before("The cart stays as it was")
write("We are sorry.")
press("InsertPara")
before("Orders placed before")
press("SwBackspace")
# somebody else corrects what Anna wrote
i_am("Luis", "Pérez")
over("from Europe", "from the EU")
doc.RecordChanges = False

doc.storeToURL("file://" + target, (value("FilterName", "MS Word 2007 XML"),))
doc.close(True)

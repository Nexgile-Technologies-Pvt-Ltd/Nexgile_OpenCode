"""Writes the Office files with made-up personal data for DSI-6.2's tests, beside this script:

    python make-personal-data.py      (needs openpyxl, python-docx and python-pptx)

customers.xlsx  a sheet of orders without personal data, a sheet of customers (names, email addresses with links,
                IBANs, telephone numbers as numbers, notes), a formula over the customers, a comment, a chart, and a
                hidden sheet
letter.docx     a letter with values split over runs, a header, a comment, a link and a table of contacts
slides.pptx     a slide with a table and a text, and speaker notes

Nobody has these data: the names are put together from lists, the IBANs and cards have right check digits and no
account, and the telephone numbers are of a range kept for stories.
"""

import datetime
import os

from docx import Document
from docx.opc.constants import RELATIONSHIP_TYPE
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from openpyxl import Workbook
from openpyxl.chart import BarChart, Reference
from openpyxl.comments import Comment
from openpyxl.styles import Font
from pptx import Presentation
from pptx.util import Inches

HERE = os.path.dirname(os.path.abspath(__file__))
WHEN = datetime.datetime(2026, 12, 1)
PEOPLE = [
    ("Anna Brandtner", "anna.brandtner@web-post.net", "DE59647436734820990788", 447700900101),
    ("Jürgen Özkan", "j.oezkan@web-post.net", "GB78NEXG58087213663790", 447700900102),
    ("Maja van der Meulen", "maja.meulen@web-post.net", "NL53NEXG9725687424", 447700900103),
    ("Sinéad O'Malley", "sinead.omalley@web-post.net", "FR0930041320517658791844315", 447700900104),
    ("Marc-André Dubreuil", "marc.dubreuil@web-post.net", "DE59647436734820990788", 447700900105),
]


def workbook():
    book = Workbook()
    orders = book.active
    orders.title = "Orders"
    orders.append(["Order", "Article", "Amount"])
    for i in range(5):
        # looks like a card number and has a wrong check digit
        orders.append([f"400673469252320{(3 + i) % 10}", "Garden chair", 12.5 + i])
    customers = book.create_sheet("Customers")
    customers.append(["Export of the shop"])
    customers.append(["No", "Name", "E-Mail", "IBAN", "Phone", "City", "Note"])
    for i, (name, email, iban, phone) in enumerate(PEOPLE):
        note = "Call +44 7700 900199 before noon" if i == 1 else "pays late"
        customers.append([i + 1, name, email, iban, phone, "Köln", note])
        customers.cell(row=i + 3, column=3).hyperlink = f"mailto:{email}"
        customers.cell(row=i + 3, column=2).font = Font(bold=True)
    customers["H2"] = "Label"
    customers["H3"] = '=B3&", "&F3'
    customers["C4"].comment = Comment("Second address: juergen.privat@web-post.net", "Shop")
    chart = BarChart()
    chart.add_data(Reference(orders, min_col=3, min_row=1, max_row=6), titles_from_data=True)
    chart.set_categories(Reference(customers, min_col=2, min_row=3, max_row=7))
    orders.add_chart(chart, "E2")
    old = book.create_sheet("Old")
    old.append(["Contact", "Phone"])
    old.append(["Priya Ramaswamy", "+44 7700 900188"])
    old.sheet_state = "hidden"
    book.properties.creator = "Shop"
    book.properties.created = book.properties.modified = WHEN
    book.save(os.path.join(HERE, "customers.xlsx"))


def link(paragraph, address, text):
    part = paragraph.part
    rid = part.relate_to(address, RELATIONSHIP_TYPE.HYPERLINK, is_external=True)
    element = OxmlElement("w:hyperlink")
    element.set(qn("r:id"), rid)
    run = OxmlElement("w:r")
    words = OxmlElement("w:t")
    words.text = text
    run.append(words)
    element.append(run)
    paragraph._p.append(element)


def letter():
    document = Document()
    document.core_properties.author = "Shop"
    document.core_properties.created = document.core_properties.modified = WHEN
    document.sections[0].header.paragraphs[0].text = "Shop, Tel. 030 1234567"
    document.add_heading("Late deliveries", 1)
    p = document.add_paragraph("Please pay to DE59 6474 ")
    p.add_run("3673 4820").bold = True
    p.add_run(" 9907 88 within 14 days, order 4006734692523203.")
    p = document.add_paragraph("Questions: ")
    link(p, "mailto:anna.brandtner@web-post.net", "anna.brandtner@web-post.net")
    p.add_run(" & friends")
    table = document.add_table(rows=1, cols=3)
    for cell, text in zip(table.rows[0].cells, ["Name", "E-Mail", "Status"]):
        cell.text = text
    for i, (name, email, _, _) in enumerate(PEOPLE):
        cells = table.add_row().cells
        cells[0].text = name
        cells[1].text = email
        cells[2].text = "open" if i % 2 else "paid"
    run = document.add_paragraph("The end.").runs[0]
    document.add_comment(run, text="Born on 17.03.1984", author="Shop", initials="S")
    document.save(os.path.join(HERE, "letter.docx"))


def slides():
    deck = Presentation()
    deck.core_properties.author = "Shop"
    deck.core_properties.created = deck.core_properties.modified = WHEN
    slide = deck.slides.add_slide(deck.slide_layouts[5])
    slide.shapes.title.text = "Our testers"
    frame = slide.shapes.add_table(len(PEOPLE) + 1, 2, Inches(1), Inches(2), Inches(6), Inches(3)).table
    frame.cell(0, 0).text, frame.cell(0, 1).text = "Full name", "Group"
    for i, (name, _, _, _) in enumerate(PEOPLE):
        frame.cell(i + 1, 0).text = name
        frame.cell(i + 1, 1).text = "A" if i % 2 else "B"
    box = slide.shapes.add_textbox(Inches(1), Inches(6), Inches(6), Inches(1)).text_frame
    box.text = "Ask maja.meulen@web-post.net for access"
    slide.notes_slide.notes_text_frame.text = "Card 4006 7346 9252 3202 pays the lunch"
    deck.save(os.path.join(HERE, "slides.pptx"))


if __name__ == "__main__":
    workbook()
    letter()
    slides()

"""
Writes the files of DRD-13 into locked/: files with a password (PASSWORD below), made from other fixtures by LibreOffice
and pypdf, a workbook with the password that Excel uses for one that is only protected against changes, a PDF whose
password is only for its owner, one with attached files, and one that names Microsoft's rights management as its lock. Run it with pypdf, and with
the Python that knows LibreOffice (`import uno`):

    python3 make-locked.py

The files are committed, so the tests need neither.
"""
import os, subprocess, time
import uno
from com.sun.star.beans import PropertyValue
from pypdf import PdfReader, PdfWriter

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'locked')
PASSWORD = 'maple-42'
FILTERS = {
    'docx': 'MS Word 2007 XML', 'doc': 'MS Word 97', 'odt': 'writer8',
    'xlsx': 'Calc MS Excel 2007 XML', 'xls': 'MS Excel 97', 'pptx': 'Impress MS PowerPoint 2007 XML',
}


def value(name, content):
    out = PropertyValue()
    out.Name, out.Value = name, content
    return out


def office(profile):
    """LibreOffice's desktop, in a process of its own."""
    child = subprocess.Popen(['soffice', '-env:UserInstallation=file://' + profile, '--headless', '--norestore', '--accept=socket,host=127.0.0.1,port=2199;urp;'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    here = uno.getComponentContext()
    resolver = here.ServiceManager.createInstanceWithContext('com.sun.star.bridge.UnoUrlResolver', here)
    for _ in range(60):
        try:
            there = resolver.resolve('uno:socket,host=127.0.0.1,port=2199;urp;StarOffice.ComponentContext')
            return child, there.ServiceManager.createInstanceWithContext('com.sun.star.frame.Desktop', there)
        except Exception:
            time.sleep(0.5)
    raise SystemExit('LibreOffice did not start')


def lock_office(desktop, source, names, password=PASSWORD):
    document = desktop.loadComponentFromURL('file://' + os.path.join(HERE, source), '_blank', 0, (value('Hidden', True),))
    for name in names:
        document.storeToURL('file://' + os.path.join(OUT, name), (value('FilterName', FILTERS[name.split('.')[-1]]), value('Password', password)))
    document.close(True)


def lock_pdf(source, name, user, algorithm='AES-256', change=lambda data: data, files={}):
    writer = PdfWriter(clone_from=PdfReader(os.path.join(HERE, source)))
    for attached, content in files.items():
        writer.add_attachment(attached, content)
    writer.encrypt(user, 'only-the-owner-9', algorithm=algorithm)
    path = os.path.join(OUT, name)
    writer.write(path)
    with open(path, 'rb') as file:
        data = change(file.read())
    with open(path, 'wb') as file:
        file.write(data)


os.makedirs(OUT, exist_ok=True)
child, desktop = office(os.path.join('/tmp', f'make-locked-{os.getpid()}'))
lock_office(desktop, 'letter.docx', ['letter.docx', 'letter.doc', 'letter.odt'])
lock_office(desktop, 'pricing.xlsx', ['pricing.xlsx', 'pricing.xls'])
lock_office(desktop, 'pricing.xlsx', ['protected-against-changes.xlsx'], 'VelvetSweatshop')
lock_office(desktop, 'roadmap.pptx', ['roadmap.pptx'])
try:
    desktop.terminate()
except Exception:
    pass  # it goes before it answers
child.wait(30)

lock_pdf('rate-limits.pdf', 'rate-limits.pdf', PASSWORD)
lock_pdf('rate-limits.pdf', 'rate-limits-2005.pdf', PASSWORD, 'RC4-128')
lock_pdf('rate-limits.pdf', 'owner-only.pdf', '')
lock_pdf('pictures.pdf', 'pictures.pdf', PASSWORD)
lock_pdf('rate-limits.pdf', 'rights.pdf', PASSWORD, 'RC4-128', lambda data: data.replace(b'/Filter /Standard', b'/Filter /MicrosoftIRMServices'))
lock_pdf('rate-limits.pdf', 'with-files.pdf', PASSWORD, files={'terms.txt': b'Nobody works on Sundays.', 'plan.dwg': b'AC1032'})

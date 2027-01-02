# /// script
# requires-python = ">=3.12"
# dependencies = ["python-docx>=1.2,<2", "click>=8.3,<9"]
# ///
"""Word document (.docx) creation and editing tool.

Commands: create, template, info, replace, extract.

Usage:
    uv run docx_tool.py COMMAND [OPTIONS]
"""

import json
import re
import sys
from html import unescape
from pathlib import Path

import click
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Pt


def write_output(text: str, output_path: str | None) -> None:
    """Write text to file or stdout."""
    if output_path:
        Path(output_path).write_text(text, encoding="utf-8")
        click.echo(f"Output written to {output_path}", err=True)
    else:
        click.echo(text)


# What the lines of a paragraph can be followed by: a list, a fence, a heading, a quote, a page break or a table
_OTHER_BLOCK = re.compile(r"^(?:[-*+] |\d{1,9}[.)] |```|~~~|#{1,6}\s|>|(?:---|\*\*\*|___)$|\|)")


def _join_lines(lines: list[str], at: int) -> tuple[str, int]:
    """The paragraph that begins at `at`, as Markdown shows it, and the line behind it.

    A line that ends there only for the eye goes on with a space. Two spaces or a \\ at its end break it.
    """
    text = lines[at].strip()
    breaks = re.search(r"(?: {2,}|\\)$", lines[at]) is not None
    at += 1
    while at < len(lines) and lines[at].strip() and not _OTHER_BLOCK.match(lines[at].strip()):
        text = f"{text.removesuffix(chr(92)) if breaks else text}{chr(10) if breaks else ' '}{lines[at].strip()}"
        breaks = re.search(r"(?: {2,}|\\)$", lines[at]) is not None
        at += 1
    return text, at


def markdown_to_docx(md_text: str, doc: Document, wrapped: bool = False, rtl: bool = False) -> None:
    """Convert simple markdown text to docx paragraphs.

    Supports: # headings (h1-h6, as Word's Heading styles), **bold**, *italic*, `code`,
    [links](url), - bullet lists and 1. numbered lists with lists inside them (each numbered
    list counts from its own first number), > quotes, ``` fenced code blocks, | pipe | tables |,
    blank lines as paragraph breaks, and --- as page breaks. Each line is a paragraph of its own,
    unless `wrapped` says that lines below each other belong together, as Markdown is shown.
    """
    lines = md_text.split("\n")
    # The lists that are open at this line, outermost first: the indent of their items, and the
    # numbering of a numbered one
    lists: list[tuple[int, str, int | None]] = []
    i = 0
    while i < len(lines):
        line = lines[i]
        stripped = line.strip()

        item = LIST_ITEM.match(line.expandtabs(4))
        if item:
            if wrapped:
                text, i = _join_lines(lines, i)
                item = LIST_ITEM.match(line[:len(line) - len(line.lstrip())].expandtabs(4) + text) or item
            else:
                i += 1
            _add_list_item(doc, item, lists)
            continue
        if stripped and not line[:1].isspace():
            lists.clear()

        # Fenced code block: its lines as they are, in a monospace font
        fence = re.match(r"^(```|~~~)", stripped)
        if fence:
            marker = fence.group(1)
            i += 1
            code: list[str] = []
            while i < len(lines) and not lines[i].strip().startswith(marker):
                code.append(lines[i])
                i += 1
            i += 1  # the closing fence
            p = doc.add_paragraph()
            run = p.add_run("\n".join(code))
            run.font.name = CODE_FONT
            run.font.size = Pt(9.5)
            continue

        # Pipe table: a header row, a |---| separator, then rows
        if stripped.startswith("|") and i + 1 < len(lines) and re.match(r"^\|?\s*:?-{2,}", lines[i + 1].strip()):
            def cells(row: str) -> list[str]:
                row = row.strip().removeprefix("|")
                if row.endswith("|") and not row.endswith("\\|"):
                    row = row[:-1]
                # A | that belongs to a cell's text is written \|, also inside `code`
                return [c.strip().replace("\\|", "|") for c in re.split(r"(?<!\\)\|", row)]
            header = cells(stripped)
            # a column of amounts stands at the right: |---:|. In a page that reads from the right, Word means the other side by it
            sides = [] if rtl else [mark.replace(" ", "") for mark in cells(lines[i + 1].strip())]
            rows: list[list[str]] = []
            i += 2
            while i < len(lines) and lines[i].strip().startswith("|"):
                rows.append(cells(lines[i]))
                i += 1
            table = doc.add_table(rows=1 + len(rows), cols=len(header))
            try:
                table.style = "Table Grid"
            except Exception:
                pass
            for r, values in enumerate([header] + rows):
                for c in range(len(header)):
                    cell_paragraph = table.rows[r].cells[c].paragraphs[0]
                    _apply_inline_formatting(cell_paragraph, values[c] if c < len(values) else "")
                    if c < len(sides) and sides[c].endswith(":"):
                        cell_paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER if sides[c].startswith(":") else WD_ALIGN_PARAGRAPH.RIGHT
                    if r == 0:
                        for run in cell_paragraph.runs:
                            run.bold = True
            continue

        # Page break
        if stripped in ("---", "***", "___"):
            doc.add_page_break()
            i += 1
            continue

        # Headings
        heading_match = re.match(r"^(#{1,6})\s+(.+)$", stripped)
        if heading_match:
            level = len(heading_match.group(1))
            _add_inline(doc.add_heading("", level=level), heading_match.group(2))
            i += 1
            continue

        # Quote
        quote_match = re.match(r"^>\s?(.*)$", stripped)
        if quote_match:
            inner = [re.sub(r"^\s*>\s?", "", line)]
            i += 1
            while wrapped and i < len(lines) and re.match(r"^\s*>", lines[i]):
                inner.append(re.sub(r"^\s*>\s?", "", lines[i]))
                i += 1
            at = 0
            while at < len(inner):
                if wrapped and not inner[at].strip():
                    at += 1
                    continue
                said, at = _join_lines(inner, at) if wrapped else (inner[at], at + 1)
                _apply_inline_formatting(doc.add_paragraph(style="Quote"), said)
            continue

        # Empty line - skip
        if not stripped:
            i += 1
            continue

        # Regular paragraph
        p = doc.add_paragraph()
        if wrapped:
            stripped, i = _join_lines(lines, i)
        else:
            i += 1
        _apply_inline_formatting(p, stripped)


CODE_FONT = "Consolas"
LIST_ITEM = re.compile(r"^(?P<indent> *)(?P<mark>[-*+]|(?P<number>\d{1,9})[.)]) +(?P<text>.+)$", re.S)


def _add_list_item(doc: Document, item: re.Match, lists: list[tuple[int, str, int | None]]) -> None:
    """Add one line of a list, at the level its indent gives it. `- - text` is an item in an item."""
    indent = len(item.group("indent"))
    while True:
        number = item.group("number")
        kind = "List Number" if number else "List Bullet"
        while lists and (lists[-1][0] > indent or (lists[-1][0] == indent and lists[-1][1] != kind)):
            lists.pop()
        if not lists or lists[-1][0] < indent:
            lists.append((indent, kind, _new_numbering(doc, min(len(lists) + 1, 3), int(number)) if number else None))
        inner = LIST_ITEM.match(item.group("text"))
        if not inner:
            break
        indent += len(item.group("mark")) + 1
        item = inner

    level = min(len(lists), 3)  # Word's template has three list styles of each kind
    paragraph = doc.add_paragraph(style=kind if level == 1 else f"{kind} {level}")
    if lists[-1][2] is not None:
        numbering = paragraph._p.get_or_add_pPr().get_or_add_numPr()
        numbering.get_or_add_numId().val = lists[-1][2]
    text = item.group("text")
    task = re.match(r"^\[([ xX])\]\s+(.*)$", text)
    if task:
        text = ("☐ " if task.group(1) == " " else "☒ ") + task.group(2)
    _add_inline(paragraph, text)


def _new_numbering(doc: Document, level: int, start: int) -> int:
    """A numbering of its own that looks like the style's: without it every list of a document counts on."""
    style = doc.styles["List Number" if level == 1 else f"List Number {level}"]
    numbering = doc.part.numbering_part.element
    of_style = numbering.num_having_numId(style.element.pPr.numPr.numId.val)
    num = numbering.add_num(of_style.abstractNumId.val)
    num.add_lvlOverride(ilvl=0).add_startOverride(start)
    return num.numId


INLINE = re.compile(
    r"(?P<ticks>`+)(?P<code>.+?)(?<!`)(?P=ticks)(?!`)"
    r"|\\(?P<escaped>[!-/:-@\[-`{-~])"
    r"|(?P<image>!?)\[(?P<label>[^\]]*)\]\((?P<href>[^)\s]+)[^)]*\)"
    r"|(?P<stars>\*{1,3})(?=\S)(?P<strong>(?:\\.|`[^`]*`|[^\\])+?)(?<=\S)(?P=stars)(?!\*)"
)


def _apply_inline_formatting(paragraph, text: str) -> None:
    """Replace the paragraph's text by `text` with its bold, italic, links and inline code."""
    paragraph.clear()
    _add_inline(paragraph, text)


def _add_inline(paragraph, text: str, bold: bool = False, italic: bool = False) -> None:
    """Add `text` as runs. Links read as "text (url)"; escapes and &lt; lose their marks, and inline code has the font of code."""
    def run(value: str, is_code: bool = False) -> None:
        if value:
            added = paragraph.add_run(value)
            added.bold = bold or None
            added.italic = italic or None
            if is_code:
                added.font.name = CODE_FONT

    plain = ""
    at = 0
    for match in INLINE.finditer(text):
        plain += unescape(text[at:match.start()])
        at = match.end()
        if match.group("code") is not None:
            run(plain)
            plain = ""
            code = match.group("code")
            # the spaces that keep a ` inside apart from the signs around it are none of the code
            run(code[1:-1] if len(code) > 2 and code[0] == code[-1] == " " and code.strip() else code, is_code=True)
        elif match.group("escaped") is not None:
            plain += match.group("escaped")
        elif match.group("href") is not None:
            label, href = unescape(match.group("label")), match.group("href")
            plain += label if match.group("image") or label == href else f"{label} ({href})"
        else:
            run(plain)
            plain = ""
            stars = len(match.group("stars"))
            _add_inline(paragraph, match.group("strong"), bold or stars >= 2, italic or stars != 2)
    run(plain + unescape(text[at:]))


@click.group()
def cli() -> None:
    """Word document (.docx) creation and editing tool.

    Which to use: No file format named ("write a launch plan document", "a report"):
    make a `doc` artifact with `create_artifact`, not a .docx. It exports to Word. Use
    `docx-tool` only when the person names Word or .docx, for a .docx they already have,
    or when `create_artifact` is not offered.
    """
    pass


@cli.command()
@click.option("--from-file", type=click.Path(exists=True, dir_okay=False), default=None, help="Input text or markdown file.")
@click.option("--text", type=str, default=None, help="Direct text content (supports basic markdown).")
@click.option("--title", type=str, default=None, help="Document title.")
@click.option("--font-size", type=float, default=11, help="Base font size in points (default: 11).")
@click.option("--rtl", is_flag=True, default=False, help="Right-to-left document (Arabic, Hebrew): paragraphs, runs and tables read from the right.")
@click.option("--wrapped", is_flag=True, default=False, help="Lines below each other are one paragraph, as Markdown is shown. Without it, each line is its own.")
@click.option("-o", "--output", type=click.Path(), required=True, help="Output .docx file path.")
def create(from_file: str | None, text: str | None, title: str | None, font_size: float, output: str, rtl: bool = False, wrapped: bool = False) -> None:
    """Create a new Word document from text or markdown.

    Provide content via --from-file (reads a .txt/.md file) or --text (inline string).
    Basic markdown formatting is supported: headings, bold, italic, lists.
    """
    if from_file is None and text is None:
        click.echo("Error: provide --from-file or --text.", err=True)
        sys.exit(1)

    try:
        doc = Document()

        # Set default font size
        style = doc.styles["Normal"]
        style.font.size = Pt(font_size)

        if title:
            doc.add_heading(title, level=0)

        if from_file:
            content = Path(from_file).read_text(encoding="utf-8")
        else:
            content = text or ""

        markdown_to_docx(content, doc, wrapped, rtl)
        if rtl:
            _make_rtl(doc)

        doc.save(output)
        click.echo(f"Document created: {output}", err=True)
    except Exception as e:
        click.echo(f"Error: {e}", err=True)
        sys.exit(1)


def _make_rtl(doc) -> None:
    """Every paragraph, run and table of `doc` reads from the right (w:bidi, w:rtl, w:bidiVisual)."""
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    # Word refuses a file whose properties are out of the schema's order: each flag goes before
    # the first of the elements the schema puts after it
    after = {
        "w:bidi": ["w:adjustRightInd", "w:snapToGrid", "w:spacing", "w:ind", "w:contextualSpacing", "w:mirrorIndents",
                   "w:suppressOverlap", "w:jc", "w:textDirection", "w:textAlignment", "w:textboxTightWrap",
                   "w:outlineLvl", "w:divId", "w:cnfStyle", "w:rPr", "w:sectPr", "w:pPrChange"],
        "w:rtl": ["w:cs", "w:em", "w:lang", "w:eastAsianLayout", "w:specVanish", "w:oMath"],
        "w:bidiVisual": ["w:tblStyleRowBandSize", "w:tblStyleColBandSize", "w:tblW", "w:jc", "w:tblCellSpacing",
                         "w:tblInd", "w:tblBorders", "w:shd", "w:tblLayout", "w:tblCellMar", "w:tblLook",
                         "w:tblCaption", "w:tblDescription"],
    }

    def flag(parent, tag: str) -> None:
        if parent.find(qn(tag)) is not None:
            return
        element = OxmlElement(tag)
        later = {qn(name) for name in after[tag]}
        for index, child in enumerate(parent):
            if child.tag in later:
                parent.insert(index, element)
                return
        parent.append(element)

    body = doc.element.body
    for p in body.iter(qn("w:p")):
        flag(p.get_or_add_pPr(), "w:bidi")
        for r in p.iter(qn("w:r")):
            flag(r.get_or_add_rPr(), "w:rtl")
    for tbl in body.iter(qn("w:tbl")):
        tblPr = tbl.find(qn("w:tblPr"))
        if tblPr is None:
            tblPr = OxmlElement("w:tblPr")
            tbl.insert(0, tblPr)
        flag(tblPr, "w:bidiVisual")


@cli.command()
@click.argument("template_file", type=click.Path(exists=True, dir_okay=False))
@click.option("--data", type=str, required=True, help="JSON string or path to JSON file with template values.")
@click.option("-o", "--output", type=click.Path(), required=True, help="Output .docx file path.")
def template(template_file: str, data: str, output: str) -> None:
    """Fill a Word document template with JSON data.

    Replaces {{placeholder}} patterns in the document with values from JSON.
    The JSON should map placeholder names to values, e.g. {"name": "John", "date": "2024-01-01"}.
    """
    try:
        # Parse data
        data_path = Path(data)
        if data_path.exists() and data_path.is_file():
            template_data = json.loads(data_path.read_text(encoding="utf-8"))
        else:
            template_data = json.loads(data)

        if not isinstance(template_data, dict):
            click.echo("Error: JSON data must be an object.", err=True)
            sys.exit(1)

        doc = Document(template_file)

        # Replace in paragraphs
        for paragraph in doc.paragraphs:
            _replace_in_paragraph(paragraph, template_data)

        # Replace in tables
        for table in doc.tables:
            for row in table.rows:
                for cell in row.cells:
                    for paragraph in cell.paragraphs:
                        _replace_in_paragraph(paragraph, template_data)

        # Replace in headers/footers
        for section in doc.sections:
            for header_footer in [section.header, section.footer]:
                if not header_footer.is_linked_to_previous:
                    for paragraph in header_footer.paragraphs:
                        _replace_in_paragraph(paragraph, template_data)

        doc.save(output)
        click.echo(f"Template filled and saved to {output}", err=True)
    except json.JSONDecodeError as e:
        click.echo(f"Error parsing JSON: {e}", err=True)
        sys.exit(1)
    except Exception as e:
        click.echo(f"Error: {e}", err=True)
        sys.exit(1)


def _replace_in_paragraph(paragraph, data: dict[str, str]) -> None:
    """Replace {{key}} placeholders in a paragraph while preserving formatting."""
    full_text = paragraph.text
    if "{{" not in full_text:
        return

    # Single-pass replacement to avoid cascading (a replacement value containing
    # {{other_key}} should not be substituted again).
    def _replacer(match: re.Match) -> str:
        key = match.group(1)
        if key in data:
            return str(data[key])
        return match.group(0)  # leave unmatched placeholders as-is

    full_text = re.sub(r"\{\{(\w+)\}\}", _replacer, full_text)

    # Rebuild runs with the replaced text
    if paragraph.runs:
        # Clear all runs except the first, put full text in first run
        for i in range(len(paragraph.runs) - 1, 0, -1):
            paragraph.runs[i].text = ""
        paragraph.runs[0].text = full_text


@cli.command()
@click.argument("file", type=click.Path(exists=True, dir_okay=False))
@click.option("-o", "--output", type=click.Path(), default=None, help="Write output to file.")
def info(file: str, output: str | None) -> None:
    """Show document information: paragraphs, sections, tables, styles."""
    try:
        doc = Document(file)

        # Count elements
        paragraph_count = len(doc.paragraphs)
        table_count = len(doc.tables)
        section_count = len(doc.sections)

        # Styles used
        styles_used = set()
        for p in doc.paragraphs:
            if p.style and p.style.name:
                styles_used.add(p.style.name)

        # Word count
        word_count = sum(len(p.text.split()) for p in doc.paragraphs)

        # Core properties
        props = doc.core_properties
        info_dict: dict[str, object] = {
            "file": str(Path(file).resolve()),
            "paragraphs": paragraph_count,
            "tables": table_count,
            "sections": section_count,
            "word_count": word_count,
            "styles_used": sorted(styles_used),
            "properties": {
                "title": props.title,
                "author": props.author,
                "subject": props.subject,
                "created": str(props.created) if props.created else None,
                "modified": str(props.modified) if props.modified else None,
                "last_modified_by": props.last_modified_by,
                "revision": props.revision,
            },
        }

        # Template placeholders
        placeholders = set()
        for p in doc.paragraphs:
            for match in re.finditer(r"\{\{(\w+)\}\}", p.text):
                placeholders.add(match.group(1))
        if placeholders:
            info_dict["template_placeholders"] = sorted(placeholders)

        write_output(json.dumps(info_dict, indent=2, default=str), output)
    except Exception as e:
        click.echo(f"Error: {e}", err=True)
        sys.exit(1)


@cli.command()
@click.argument("file", type=click.Path(exists=True, dir_okay=False))
@click.option("--find", type=str, required=True, help="Text to find.")
@click.option("--replace-with", type=str, required=True, help="Replacement text.")
@click.option("--case-sensitive/--no-case-sensitive", default=True, help="Case-sensitive matching (default: yes).")
@click.option("-o", "--output", type=click.Path(), required=True, help="Output .docx file path.")
def replace(file: str, find: str, replace_with: str, case_sensitive: bool, output: str) -> None:
    """Find and replace text in a Word document."""
    try:
        doc = Document(file)
        count = 0

        for paragraph in doc.paragraphs:
            c = _find_replace_paragraph(paragraph, find, replace_with, case_sensitive)
            count += c

        for table in doc.tables:
            for row in table.rows:
                for cell in row.cells:
                    for paragraph in cell.paragraphs:
                        c = _find_replace_paragraph(paragraph, find, replace_with, case_sensitive)
                        count += c

        # Replace in headers/footers
        for section in doc.sections:
            for header_footer in [section.header, section.footer]:
                if not header_footer.is_linked_to_previous:
                    for paragraph in header_footer.paragraphs:
                        c = _find_replace_paragraph(paragraph, find, replace_with, case_sensitive)
                        count += c

        doc.save(output)
        click.echo(f"Replaced {count} occurrence(s). Saved to {output}", err=True)
    except Exception as e:
        click.echo(f"Error: {e}", err=True)
        sys.exit(1)


def _find_replace_paragraph(paragraph, find: str, replace_with: str, case_sensitive: bool) -> int:
    """Replace text in a paragraph, returns count of replacements."""
    full_text = paragraph.text
    check_text = full_text if case_sensitive else full_text.lower()
    find_text = find if case_sensitive else find.lower()

    if find_text not in check_text:
        return 0

    count = check_text.count(find_text)

    if case_sensitive:
        new_text = full_text.replace(find, replace_with)
    else:
        # Case-insensitive replace
        pattern = re.compile(re.escape(find), re.IGNORECASE)
        new_text = pattern.sub(replace_with, full_text)

    # Rebuild runs
    if paragraph.runs:
        for i in range(len(paragraph.runs) - 1, 0, -1):
            paragraph.runs[i].text = ""
        paragraph.runs[0].text = new_text

    return count


@cli.command()
@click.argument("file", type=click.Path(exists=True, dir_okay=False))
@click.option("--include-tables/--no-tables", default=True, help="Include table content (default: yes).")
@click.option("-o", "--output", type=click.Path(), default=None, help="Write output to file.")
def extract(file: str, include_tables: bool, output: str | None) -> None:
    """Extract all text content from a Word document."""
    try:
        doc = Document(file)
        parts: list[str] = []

        for paragraph in doc.paragraphs:
            text = paragraph.text.strip()
            if text:
                # Add heading markers
                if paragraph.style and paragraph.style.name.startswith("Heading"):
                    try:
                        level = int(paragraph.style.name.split()[-1])
                        text = "#" * level + " " + text
                    except (ValueError, IndexError):
                        pass
                parts.append(text)

        if include_tables:
            for t_idx, table in enumerate(doc.tables):
                parts.append(f"\n[Table {t_idx + 1}]")
                for row in table.rows:
                    cells = [cell.text.strip() for cell in row.cells]
                    parts.append(" | ".join(cells))

        write_output("\n".join(parts), output)
    except Exception as e:
        click.echo(f"Error: {e}", err=True)
        sys.exit(1)


if __name__ == "__main__":
    cli()

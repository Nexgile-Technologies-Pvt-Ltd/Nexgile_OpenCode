from __future__ import annotations

import re
import tempfile
import unittest
import zipfile
from pathlib import Path

from ._tool_test_harness import build_env, run_tool


class DocxToolSmokeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.env = build_env()
        cls.tmpdir_obj = tempfile.TemporaryDirectory(prefix="docx-tool-smoke-")
        cls.tmpdir = Path(cls.tmpdir_obj.name)

    @classmethod
    def tearDownClass(cls) -> None:
        cls.tmpdir_obj.cleanup()

    def run_tool(self, *args: str):
        return run_tool("docx-tool", *args, env=self.env)

    def test_create_extract_template_and_replace(self) -> None:
        created = self.tmpdir / "created.docx"
        create = self.run_tool(
            "create",
            "--text",
            "# Report\n\nHello **world**",
            "--title",
            "Q1",
            "-o",
            str(created),
        )
        self.assertEqual(create.returncode, 0, msg=create.stderr)
        self.assertTrue(created.exists())

        extracted = self.run_tool("extract", str(created))
        self.assertEqual(extracted.returncode, 0, msg=extracted.stderr)
        self.assertIn("Report", extracted.stdout)
        self.assertIn("Hello", extracted.stdout)

        template_doc = self.tmpdir / "template.docx"
        tmpl = self.run_tool("create", "--text", "Hello {{name}}", "-o", str(template_doc))
        self.assertEqual(tmpl.returncode, 0, msg=tmpl.stderr)

        filled_doc = self.tmpdir / "filled.docx"
        fill = self.run_tool(
            "template",
            str(template_doc),
            "--data",
            '{"name":"Balint"}',
            "-o",
            str(filled_doc),
        )
        self.assertEqual(fill.returncode, 0, msg=fill.stderr)

        extracted_filled = self.run_tool("extract", str(filled_doc))
        self.assertEqual(extracted_filled.returncode, 0, msg=extracted_filled.stderr)
        self.assertIn("Balint", extracted_filled.stdout)

        replaced_doc = self.tmpdir / "replaced.docx"
        repl = self.run_tool(
            "replace",
            str(filled_doc),
            "--find",
            "Balint",
            "--replace-with",
            "Craft Agent",
            "-o",
            str(replaced_doc),
        )
        self.assertEqual(repl.returncode, 0, msg=repl.stderr)

        extracted_replaced = self.run_tool("extract", str(replaced_doc))
        self.assertIn("Craft Agent", extracted_replaced.stdout)

    def paragraphs(self, markdown: str) -> list[tuple[str, str]]:
        """Each paragraph of the Word file made from `markdown`: its style and its text."""
        source, made = self.tmpdir / "source.md", self.tmpdir / "made.docx"
        source.write_text(markdown, encoding="utf-8")
        create = self.run_tool("create", "--from-file", str(source), "-o", str(made))
        self.assertEqual(create.returncode, 0, msg=create.stderr)
        self.parts = {name: zipfile.ZipFile(made).read(name).decode("utf-8") for name in ("word/document.xml", "word/numbering.xml")}
        found = []
        for paragraph in re.findall(r"<w:p>.*?</w:p>", self.parts["word/document.xml"], re.S):
            style = re.search(r'<w:pStyle w:val="([^"]+)"', paragraph)
            text = "".join(re.findall(r"<w:t(?: [^>]*)?>([^<]*)</w:t>", paragraph))
            found.append((style.group(1) if style else "", text.replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")))
        return found

    def test_text_reads_as_in_the_document(self) -> None:
        self.assertEqual(
            self.paragraphs(
                "# 日报 **说明** &lt;b&gt;\n\n"
                "第一条 &lt;b&gt;x&lt;/b&gt; & `a &lt; b`, `List<*>` and *斜体*, \\*not\\*\n\n"
                "**bold `code*` inside** 2 * 3 * 4 [guide](https://example.test/a?b=1&c=2)"
            ),
            [
                ("Heading1", "日报 说明 <b>"),
                ("", "第一条 <b>x</b> & a &lt; b, List<*> and 斜体, *not*"),
                ("", "bold code* inside 2 * 3 * 4 guide (https://example.test/a?b=1&c=2)"),
            ],
        )

    def test_lists_inside_lists_and_numbers_from_the_start(self) -> None:
        self.assertEqual(
            self.paragraphs("- one\n  - two\n    - three\n- - four\n- [x] done\n\n1. first\n2. second\n   - inner\n3. third\n\n## Next\n\n1. again\n\nText\n\n5. five"),
            [
                ("ListBullet", "one"), ("ListBullet2", "two"), ("ListBullet3", "three"), ("ListBullet2", "four"), ("ListBullet", "☒ done"),
                ("ListNumber", "first"), ("ListNumber", "second"), ("ListBullet2", "inner"), ("ListNumber", "third"),
                ("Heading2", "Next"), ("ListNumber", "again"), ("", "Text"), ("ListNumber", "five"),
            ],
        )
        used = re.findall(r'<w:numId w:val="(\d+)"/></w:numPr></w:pPr><w:r>', self.parts["word/document.xml"])
        self.assertEqual([used.index(n) for n in used], [0, 0, 0, 3, 4], msg="each numbered list has a numbering of its own")
        self.assertEqual(re.findall(r'<w:startOverride w:val="(\d+)"/>', self.parts["word/numbering.xml"]), ["1", "1", "5"])

    def test_a_cell_may_hold_a_bar(self) -> None:
        cells = self.paragraphs("| Class | Rule |\n| --- | --- |\n| `a\\|b` | x \\| y &lt;z&gt; |\n| only one |")
        self.assertEqual([text for _, text in cells], ["Class", "Rule", "a|b", "x | y <z>", "only one"])

    def test_template_invalid_json_fails(self) -> None:
        template_doc = self.tmpdir / "bad-template.docx"
        create = self.run_tool("create", "--text", "Hello {{name}}", "-o", str(template_doc))
        self.assertEqual(create.returncode, 0, msg=create.stderr)

        out = self.tmpdir / "bad-output.docx"
        result = self.run_tool("template", str(template_doc), "--data", "{not-json}", "-o", str(out))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Error parsing JSON", result.stderr)


if __name__ == "__main__":
    unittest.main()

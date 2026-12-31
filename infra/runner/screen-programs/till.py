"""The till of the screen's container test, in Qt: a text, a button, and what was sold in the file argv[1]."""
import sys
from pathlib import Path

from PySide6.QtWidgets import QApplication, QLabel, QLineEdit, QPushButton, QVBoxLayout, QWidget

app = QApplication(sys.argv)
window = QWidget()
window.setWindowTitle("Till Qt")
window.resize(520, 300)
page = QVBoxLayout(window)
text = QLineEdit()
sold = QLabel("Nothing sold")
button = QPushButton("New sale")
colours = ["#bfe8c8", "#ffffff"]


def sell() -> None:
    sold.setText(f"Sold: {text.text()}")
    window.setStyleSheet(f"background: {colours[0]}")
    colours.reverse()
    Path(sys.argv[1]).write_text(text.text(), encoding="utf-8")


button.clicked.connect(sell)
for part in (text, sold, button):
    page.addWidget(part)
window.show()
text.setFocus()
app.exec()

"""Files that customers upload, kept in one folder for each customer."""
import os
import secrets
from pathlib import Path

MAX_BYTES = 10 * 1024 * 1024
ALLOWED = {".pdf", ".png", ".jpg"}


class Refused(Exception):
    pass


def place_of(root: Path, customer: int, name: str) -> Path:
    """Where the file `name` of this customer is. A name that leads out of their folder is refused."""
    folder = (root / str(customer)).resolve()
    place = (folder / name).resolve()
    if not place.is_relative_to(folder) or place == folder:
        raise Refused("not a name of a file")
    return place


def save(root: Path, customer: int, name: str, data: bytes) -> Path:
    """Writes the whole file or none: somebody who reads at the same moment never gets half of it."""
    if len(data) > MAX_BYTES:
        raise Refused("too large")
    place = place_of(root, customer, name)
    if place.suffix.lower() not in ALLOWED:
        raise Refused("this kind of file is not taken")
    place.parent.mkdir(parents=True, exist_ok=True)
    draft = place.with_name(f".{place.name}.{secrets.token_hex(8)}")
    try:
        draft.write_bytes(data)
        os.replace(draft, place)
    finally:
        draft.unlink(missing_ok=True)
    return place


def used_bytes(root: Path, customer: int) -> int:
    folder = root / str(customer)
    if not folder.exists():
        return 0
    return sum(file.stat().st_size for file in folder.rglob("*") if file.is_file())

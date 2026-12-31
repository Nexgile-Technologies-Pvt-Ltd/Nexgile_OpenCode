"""What the web server calls. `customer` comes from the sign-in, `name` from the address that the browser sent."""
from pathlib import Path

from .uploads import Refused, place_of, save, used_bytes

QUOTA = 100 * 1024 * 1024


def download(root: Path, customer: int, name: str) -> tuple[int, bytes]:
    try:
        place = place_of(root, customer, name)
    except Refused:
        return 404, b""
    if not place.is_file():
        return 404, b""
    return 200, place.read_bytes()


def upload(root: Path, customer: int, name: str, data: bytes) -> tuple[int, str]:
    if used_bytes(root, customer) + len(data) > QUOTA:
        return 413, "Your space is full."
    try:
        save(root, customer, name, data)
    except Refused as error:
        return 400, str(error)
    return 201, "saved"

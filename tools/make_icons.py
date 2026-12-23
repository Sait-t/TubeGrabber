"""Generate TubeGrab icons: PNG set + Windows .ico files, per theme.
Pure stdlib — no dependencies.

Themes: bubblegum (default) · terminal (OLED neon) · paper · mint
"""
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXT_ICONS = ROOT / "extension" / "icons"      # popup/manifest icons (bubblegum)
APP_ICO = ROOT / "app" / "icon.ico"           # exe icon (bubblegum)
APP_THEMES_ICO = ROOT / "app" / "icons"       # runtime win.setIcon per theme
APP_THEMES_PNG = ROOT / "app" / "renderer" / "icons"  # titlebar/header logos

# theme -> (background, arrow, tray)
THEMES = {
    "bubblegum": ((255, 107, 157, 255), (255, 255, 255, 255), (142, 207, 232, 255)),
    "terminal":  ((0, 0, 0, 255),       (0, 255, 170, 255),   (0, 212, 255, 255)),
    "paper":     ((91, 124, 250, 255),  (255, 255, 255, 255), (157, 177, 255, 255)),
    "mint":      ((47, 191, 143, 255),  (255, 255, 255, 255), (143, 216, 200, 255)),
    "lavender":  ((167, 139, 250, 255), (255, 255, 255, 255), (216, 180, 254, 255)),
    "sunset":    ((255, 122, 89, 255),  (255, 255, 255, 255), (255, 179, 92, 255)),
    "ocean":     ((56, 189, 248, 255),  (255, 255, 255, 255), (94, 234, 212, 255)),
    "synthwave": ((255, 113, 206, 255), (255, 255, 255, 255), (1, 205, 254, 255)),
    "nord":      ((136, 192, 208, 255), (255, 255, 255, 255), (180, 142, 173, 255)),
    "gold":      ((212, 175, 55, 255),  (255, 255, 255, 255), (240, 215, 140, 255)),
    "crimson":   ((0, 0, 0, 255),       (255, 71, 87, 255),   (255, 122, 133, 255)),
    "sapphire":  ((0, 0, 0, 255),       (77, 159, 255, 255),  (125, 211, 252, 255)),
    "berry":     ((214, 51, 108, 255), (255, 255, 255, 255), (142, 207, 232, 255)),
}


def make(size, palette):
    bg, fg, ac = palette
    s = size
    r = 0.18 * s  # corner radius
    rows = []
    for y in range(s):
        row = []
        for x in range(s):
            dx = max(r - x, x - (s - 1 - r), 0)
            dy = max(r - y, y - (s - 1 - r), 0)
            if dx * dx + dy * dy > r * r:
                row.append((0, 0, 0, 0))
                continue
            px = bg
            if abs(x - 0.5 * s) <= 0.085 * s and 0.16 * s <= y <= 0.52 * s:
                px = fg
            if 0.50 * s <= y <= 0.74 * s:
                hw = 0.22 * s * (0.74 * s - y) / (0.24 * s)
                if abs(x - 0.5 * s) <= hw:
                    px = fg
            if abs(x - 0.5 * s) <= 0.26 * s and 0.80 * s <= y <= 0.87 * s:
                px = ac
            row.append(px)
        rows.append(row)
    return rows


def png_bytes(size, rows):
    raw = b"".join(b"\x00" + bytes(v for px in row for v in px) for row in rows)

    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr)
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def bmp_entry(size, rows):
    """ICO BMP entry: BITMAPINFOHEADER + bottom-up BGRA XOR + AND mask."""
    xor = bytearray()
    for y in range(size - 1, -1, -1):
        for x in range(size):
            r, g, b, a = rows[y][x]
            xor += bytes((b, g, r, a))
    row_bytes = ((size + 31) // 32) * 4
    mask = bytearray()
    for y in range(size - 1, -1, -1):
        row = bytearray(row_bytes)
        for x in range(size):
            if rows[y][x][3] == 0:
                row[x // 8] |= 0x80 >> (x % 8)
        mask += row
    hdr = struct.pack("<IiiHHIIiiII", 40, size, size * 2, 1, 32, 0,
                      len(xor) + len(mask), 0, 0, 0, 0)
    return hdr + bytes(xor) + bytes(mask)


def ico_bytes(palette, sizes=(16, 32, 48)):
    entries = []
    for s in sizes:
        rows = make(s, palette)
        if s == 256:
            entries.append((s, png_bytes(s, rows)))
        else:
            entries.append((s, bmp_entry(s, rows)))
    n = len(entries)
    out = struct.pack("<HHH", 0, 1, n)
    offset = 6 + 16 * n
    body = b""
    for size, data in entries:
        out += struct.pack("<BBBBHHII", size % 256, size % 256, 0, 0, 1, 32,
                           len(data), offset)
        offset += len(data)
        body += data
    return out + body


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    print("wrote", path)


def main():
    # Extension icons (bubblegum)
    for size in (16, 48, 128):
        write(EXT_ICONS / f"icon{size}.png", png_bytes(size, make(size, THEMES["bubblegum"])))
    # Exe icon (bubblegum, full size range)
    write(APP_ICO, ico_bytes(THEMES["bubblegum"], sizes=(16, 32, 48, 128, 256)))
    # Per-theme runtime icons
    for name, palette in THEMES.items():
        write(APP_THEMES_ICO / f"{name}.ico", ico_bytes(palette))
        write(APP_THEMES_PNG / f"{name}.png", png_bytes(128, make(128, palette)))


if __name__ == "__main__":
    main()

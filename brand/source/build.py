"""Draws every vector file of the Lantern PDF logo: python3 -B source/build.py, then node source/export.mjs"""
import re
from pathlib import Path
from shapes import *

KIT = Path(__file__).resolve().parent.parent


def save(name_, parts, w=256, h=256):
    p = KIT / name_
    p.parent.mkdir(parents=True, exist_ok=True)
    body = '\n  '.join(parts)
    p.write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {n(w)} {n(h)}" width="{n(w)}" height="{n(h)}" role="img" aria-label="Lantern PDF">\n'
                 f'  <title>Lantern PDF</title>\n  {body}\n</svg>\n')


def colour(k=1.0, x=0.0, y=0.0):
    return shift(lantern(WHITE, YELLOW, ORANGE, YELLOW, WHITE), k, x, y)


def plain(c, k=1.0, x=0.0, y=0.0):
    """One colour. On light grounds the page is a line, so it stays white. On dark grounds the page itself is white,
    and the gaps are a little wider, because white looks heavier than black."""
    kind = dict(gap=10, bend=14.5) if c == WHITE else dict(outline=9)
    return shift(lantern(c, c, c, c, c, **kind), k, x, y)


def tile(shape=TILE, k=.84):
    return [path(VIOLET, shape)] + colour(k, 128 - 128 * k, 128 - 127 * k)       # the lantern reaches from 12 to 242: its middle is 127


# name of the version: (picture in its tile or bare, colour of Lantern, colour of PDF)
KINDS = {
    'color': ('tile', INK, VIOLET),
    'color-on-dark': ('tile', WHITE, YELLOW),
    'color-on-violet': ('bare', WHITE, YELLOW),
    'black': ('plain', '#000000', '#000000'),
    'white': ('plain', WHITE, WHITE),
    'violet': ('plain', VIOLET, VIOLET),
}


def picture(kind, ink, height, x=0.0, y=0.0):
    """The picture at a given height, cut to its edges. Returns the parts and the width."""
    if kind == 'tile':
        return shift(tile(), height / 256, x, y), height
    # the bare lantern is 186 wide and 230 high. The white one has wider gaps, so it is a little larger
    left, top, w, h = (34, 11, 188, 233) if kind == 'plain' and ink == WHITE else (35, 12, 186, 230)
    k = height / h
    draw = colour if kind == 'bare' else lambda *a: plain(ink, *a)
    return draw(k, x - left * k, y - top * k), w * k


def segments(d):
    """A path as absolute points: moves, lines and curves. Parts of circles become curves of at most a quarter turn."""
    tokens = re.findall(r'[A-Za-z]|-?[\d.]+', d)
    out, i, cmd, x, y = [], 0, '', 0.0, 0.0
    start = (0.0, 0.0)
    while i < len(tokens):
        if tokens[i].isalpha():
            cmd, i = tokens[i], i + 1
            if cmd == 'Z':
                out.append(('Z',))
                x, y = start
                continue
        need = {'M': 2, 'L': 2, 'H': 1, 'V': 1, 'C': 6, 'A': 7, 'a': 7}[cmd]
        v = [float(t) for t in tokens[i:i + need]]
        i += need
        if cmd in 'Aa':
            r, large, sweep = v[0], v[3], v[4]
            ex, ey = (v[5], v[6]) if cmd == 'A' else (x + v[5], y + v[6])
            half = math.dist((x, y), (ex, ey)) / 2
            r = max(r, half)
            off = math.sqrt(max(0, r * r - half * half)) * (1 if large != sweep else -1)
            ux, uy = (ex - x) / (2 * half), (ey - y) / (2 * half)
            cx, cy = (x + ex) / 2 - uy * off, (y + ey) / 2 + ux * off
            a0, a1 = math.atan2(y - cy, x - cx), math.atan2(ey - cy, ex - cx)
            if sweep and a1 <= a0: a1 += 2 * math.pi
            if not sweep and a1 >= a0: a1 -= 2 * math.pi
            steps = math.ceil(abs(a1 - a0) / (math.pi / 2) - 1e-6)
            g = (a1 - a0) / steps
            t = 4 / 3 * math.tan(g / 4) * r
            for s in range(steps):
                p, q = a0 + s * g, a0 + (s + 1) * g
                end = (ex, ey) if s == steps - 1 else (cx + r * math.cos(q), cy + r * math.sin(q))
                out.append(('C', cx + r * math.cos(p) - t * math.sin(p), cy + r * math.sin(p) + t * math.cos(p), end[0] + t * math.sin(q), end[1] - t * math.cos(q), *end))
            x, y = ex, ey
            continue
        if cmd == 'H': x = v[0]
        elif cmd == 'V': y = v[0]
        else: x, y = v[-2:]
        if cmd == 'M':
            start, cmd = (x, y), 'L'
            out.append(('M', x, y))
        else:
            out.append(('C', *v) if cmd == 'C' else ('L', x, y))
    return out


def pdf(name_, parts, w, h):
    """A print file with real curves and nothing else in it."""
    ops = [f'1 0 0 -1 0 {n(h)} cm']
    for part in parts:
        rgb = re.search(r'fill="#(\w+)"', part).group(1)
        # pure black and white as one ink, or a printer would mix the black from four
        ops.append({'000000': '0 g', 'FFFFFF': '1 g'}.get(rgb) or ' '.join(f'{int(rgb[i:i + 2], 16) / 255:.4f}' for i in (0, 2, 4)) + ' rg')
        for seg in segments(re.search(r' d="([^"]+)"', part).group(1)):
            ops.append(' '.join(f'{v:.3f}' for v in seg[1:]) + ' ' + {'M': 'm', 'L': 'l', 'C': 'c', 'Z': 'h'}[seg[0]])
        ops.append('f*' if 'evenodd' in part else 'f')
    body = '\n'.join(ops).encode()
    objects = [b'<< /Type /Catalog /Pages 2 0 R >>', b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
               f'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {w:.3f} {h:.3f}] /Contents 4 0 R /Resources << >> >>'.encode(),
               f'<< /Length {len(body)} >>\nstream\n'.encode() + body + b'\nendstream', b'<< /Title (Lantern PDF) >>']
    out, at = b'%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', []
    for i, o in enumerate(objects, 1):
        at.append(len(out))
        out += f'{i} 0 obj\n'.encode() + o + b'\nendobj\n'
    table = len(out)
    out += f'xref\n0 {len(objects) + 1}\n0000000000 65535 f \n'.encode() + b''.join(f'{a:010d} 00000 n \n'.encode() for a in at)
    out += f'trailer\n<< /Size {len(objects) + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n{table}\n%%EOF\n'.encode()
    p = KIT / name_
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(out)


def logo(name_, parts, w=256, h=256):
    save(f'logo/svg/lantern-pdf-{name_}.svg', parts, w, h)
    pdf(f'logo/print/lantern-pdf-{name_}.pdf', parts, w, h)


def android(name_, parts):
    """A vector drawing for Android: 108 wide, and only the middle 66 is always seen."""
    out = []
    for part in parts:
        fill, d = re.search(r'fill="(#\w+)"', part).group(1), re.search(r' d="([^"]+)"', part).group(1)
        rule = ' android:fillType="evenOdd"' if 'evenodd' in part else ''
        out.append(f'  <path android:fillColor="{fill}"{rule} android:pathData="{d}" />')
    p = KIT / 'icons/android/res/drawable' / name_
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text('<?xml version="1.0" encoding="utf-8"?>\n<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" '
                 'android:viewportWidth="108" android:viewportHeight="108">\n' + '\n'.join(out) + '\n</vector>\n')


if __name__ == '__main__':
    for kind, (art, first, second) in KINDS.items():
        parts, w = picture(art, first, 256)
        words, right = name(176, w + 64, 216, first, second)          # as far apart as the free space around the logo
        logo(f'horizontal-{kind}', parts + words, right, 256)

        if art == 'tile':                                          # for page headers: the picture drawn for 24 px
            parts = [path(VIOLET, TILE)] + shift(tiny(24)[1:], 256 / 24, 0, 0)
            logo(f'horizontal-small-{kind}', parts + words, right, 256)

        words, right = name(88, 0, 392, first, second)
        parts, w = picture(art, first, 256)
        parts, w = picture(art, first, 256, right / 2 - w / 2, 0)
        logo(f'stacked-{kind}', parts + words, right, 392 + OVER)

        if kind != 'color-on-violet':
            words, right = name(148, 0, 148, first, second)
            logo(f'wordmark-{kind}', words, right, 148 + OVER)

    logo('symbol-color', tile())
    logo('symbol-color-on-violet', colour(1, 0, 1))
    for kind, c in (('black', '#000000'), ('white', WHITE), ('violet', VIOLET)):
        logo(f'symbol-{kind}', plain(c, 1, 0, 1))

    save('icons/source/app-icon.svg', tile())
    save('icons/source/app-icon-square.svg', tile(SQUARE, .70))
    for size in (16, 24, 32):
        save(f'icons/source/icon-{size}.svg', tiny(size), size, size)

    k = 66 / 256                                                   # the lantern fits the circle that every phone shows
    android('icon_front.xml', colour(k, 54 - 128 * k, 54 - 127 * k))
    android('icon_plain.xml', plain(WHITE, k, 54 - 128 * k, 54 - 127 * k))
    android('icon_back.xml', [path(VIOLET, 'M0 0 H108 V108 H0 Z')])
    p = KIT / 'icons/android/res/mipmap-anydpi-v26/icon.xml'
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text('<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
                 '  <background android:drawable="@drawable/icon_back" />\n  <foreground android:drawable="@drawable/icon_front" />\n'
                 '  <monochrome android:drawable="@drawable/icon_plain" />\n</adaptive-icon>\n')

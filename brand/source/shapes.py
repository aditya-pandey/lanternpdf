"""The exact geometry of the Lantern PDF logo: the lantern is only straight lines and parts of circles."""
import json
import math
import pathlib
import re

VIOLET, YELLOW, ORANGE, WHITE, INK = '#5B17F2', '#FFC91F', '#FF8A1F', '#FFFFFF', '#14181B'


def n(v):
    return f'{v:.2f}'.rstrip('0').rstrip('.').replace('-0', '0') if abs(v) < .005 else f'{v:.2f}'.rstrip('0').rstrip('.')


def path(fill, d, rule=''):
    return f'<path fill="{fill}"{rule} d="{d}"/>'


def poly(points, trim=0.0, sharp=()):
    """A closed shape. Every corner is rounded off by the same length, so that pointed corners keep their place."""
    out = []
    for i, p in enumerate(points):
        a, b = points[i - 1], points[(i + 1) % len(points)]
        ua, ub = [((q[0] - p[0]) / math.dist(p, q), (q[1] - p[1]) / math.dist(p, q)) for q in (a, b)]
        turn = ua[0] * ub[1] - ua[1] * ub[0]
        cut = 0 if i in sharp else trim
        radius = cut * math.tan(math.acos(max(-1, min(1, ua[0] * ub[0] + ua[1] * ub[1]))) / 2)
        s, e = (p[0] + ua[0] * cut, p[1] + ua[1] * cut), (p[0] + ub[0] * cut, p[1] + ub[1] * cut)
        out.append(f'{"L" if out else "M"}{n(s[0])} {n(s[1])}' + (f' A{n(radius)} {n(radius)} 0 0 {int(turn < 0)} {n(e[0])} {n(e[1])}' if cut else ''))
    return ' '.join(out) + ' Z'


# --- The lantern, on a canvas of 256. The light comes from the upper left. ---
def lantern(page, lit, shade, fold, handle, gap=9, bend=15, trim=3, outline=0):
    """Folded from paper: the front is a page with a folded corner. The corner below is cut as far as the upper one is folded, so that
    page and fold together are a D, for deep and deepti, the lamp and its glow in Hindi. The handle is exactly as wide as the flat top of the cap.
    `outline` draws the page as a line of that thickness: on light grounds the page of a one-colour version stays white."""
    a, b, t, u = 84, 172, 74, 192                                  # the page
    wing, flap, slit, slope, foot = 40, 38, gap - 1, 18, 14
    top, x0, x1 = t - gap - slope, a + slope, b - slope
    ro = (x1 - x0) / 2
    ri, cy = ro - bend, top - 9
    arch = lambda x, r, way: f'A{n(r)} {n(r)} 0 0 {way} {n(x)} {n(cy)}'
    base = poly([(b, t - gap), (a, t - gap), (x0, top), (x1, top)], trim, sharp=(2, 3))
    if handle == lit:                                              # one colour: handle and cap are one piece
        roof = base.replace(f'L{n(x0)} {n(top)} L{n(x1)} {n(top)}', f'L{n(x0)} {n(top)} V{n(cy)} {arch(x1, ro, 1)} V{n(top)}')
        out = [path(lit, f'{roof} M{n(x0 + bend)} {n(top)} V{n(cy)} {arch(x1 - bend, ri, 1)} V{n(top)} Z', ' fill-rule="evenodd"')]
    else:                                                          # the handle reaches a little under the cap, so that no seam shows
        low = top + 2
        out = [path(handle, f'M{n(x0)} {n(low)} V{n(cy)} {arch(x1, ro, 1)} V{n(low)} H{n(x1 - bend)} V{n(cy)} {arch(x0 + bend, ri, 0)} V{n(low)} Z'), path(lit, base)]
    out.append(path(lit, poly([(a - gap, t), (a - gap, u), (a - gap - wing, u - wing), (a - gap - wing, t + wing)], trim)))
    out.append(path(shade, poly([(b + gap, t), (b + gap + wing, t + wing), (b + gap + wing, u - wing), (b + gap, u)], trim)))
    c, k, i = b - flap - slit, t + flap + slit, outline
    sheet = poly([(a, t), (c, t), (c, k), (b, k), (b, u - flap), (b - flap, u), (a, u)], trim)
    if i:
        d = i * (math.sqrt(2) - 1)
        sheet += ' ' + poly([(a + i, t + i), (c - i, t + i), (c - i, k + i), (b - i, k + i), (b - i, u - flap - d), (b - flap - d, u - i), (a + i, u - i)])
    out.append(path(page, sheet, ' fill-rule="evenodd"' if i else ''))
    out.append(path(fold, poly([(b - flap, t), (b, t + flap), (b - flap, t + flap)], trim)))
    out.append(path(shade, poly([(a, u + gap), (b, u + gap), (x1, u + gap + slope), (x0, u + gap + slope)], trim)))
    y = u + 2 * gap + slope
    out.append(path(lit, poly([(x0, y), (x1, y), (x1, y + foot), (x0, y + foot)], trim)))
    return out


TILE = 'M58 0 H198 C236 0 256 20 256 58 V198 C256 236 236 256 198 256 H58 C20 256 0 236 0 198 V58 C0 20 20 0 58 0 Z'
SQUARE = 'M0 0 H256 V256 H0 Z'


# --- The name, in the same letters as the app: Bricolage Grotesque at the weight of its headline. `letters.swift` takes them out of the
# font. Capitals 148 high. The left edge is 0, the line it stands on is 0. Round letters reach OVER below that line. ---
C, OVER = 148, 3
LETTERS = json.loads((pathlib.Path(__file__).parent / 'letters.json').read_text())


def move(d, k, x, y):
    """Bakes size and place into a path, so that no transform is left in the files. Half circles are written as two
    quarters: with rounded numbers a single half circle comes out flat."""
    out, at, start = [], (0.0, 0.0), (0.0, 0.0)
    put = lambda cmd, *v: out.append(cmd + ' '.join(n(i) for i in v))
    for cmd, text in re.findall(r'([A-Za-z])([^A-Za-z]*)', d):
        v = [float(t) for t in text.split()]
        if cmd == 'Z':
            out.append('Z')
            at = start
        elif cmd in 'Aa':
            r, large, way = v[0], int(v[3]), int(v[4])
            end = (v[5], v[6]) if cmd == 'A' else (at[0] + v[5], at[1] + v[6])
            stops = [end]
            if abs(math.dist(at, end) - 2 * r) < .01:
                mx, my = (at[0] + end[0]) / 2, (at[1] + end[1]) / 2
                dx, dy = at[0] - mx, at[1] - my
                stops, large = [(mx - dy, my + dx) if way else (mx + dy, my - dx), end], 0
            for q in stops:
                put('A', r * k, r * k, 0, large, way, q[0] * k + x, q[1] * k + y)
            at = end
        elif cmd == 'H':
            put('H', v[0] * k + x)
            at = (v[0], at[1])
        elif cmd == 'V':
            put('V', v[0] * k + y)
            at = (at[0], v[0])
        else:
            put(cmd, *(c * k + (y if i % 2 else x) for i, c in enumerate(v)))
            at = (v[-2], v[-1])
            start = at if cmd == 'M' else start
    return ' '.join(out)


def shift(parts, k, x, y):
    """The same for finished paths."""
    out = []
    for part in parts:
        head, d = part.split(' d="')
        out.append(f'{head} d="{move(d[:-3], k, x, y)}"/>')
    return out


def name(cap_height, x, base, first, second):
    """"Lantern PDF". Returns the two words as paths and the right edge. PDF always stays in one piece."""
    k = cap_height / C
    return [path(c, move(d, k, x, base)) for c, d in zip((first, second), LETTERS['words'])], x + LETTERS['width'] * k


# --- Tiny sizes: separate drawings on the pixel grid, because the big one would blur ---
def tiny(size):
    if size == 16:                                                 # handle, page and sides only
        r, parts = 3.5, [
            (WHITE, 'M6 4 V2 L7 1 H9 L10 2 V4 H9 V2 H7 V4 Z'),
            (YELLOW, 'M6 4 H10 L11 5 H5 Z'),
            (YELLOW, 'M4 6 V12 L2 10 V8 Z'), (ORANGE, 'M12 6 V12 L14 10 V8 Z'),
            (WHITE, 'M5 6 H8 V9 H11 V10 L9 12 H5 Z'), (YELLOW, 'M9 6 L11 8 H9 Z'),
            (ORANGE, 'M5 13 H11 L10 14 H6 Z')]
    elif size == 24:
        r, parts = 5.25, [
            (WHITE, 'M9 6 V5 A3 3 0 0 1 15 5 V6 H13 V5 A1 1 0 0 0 11 5 V6 Z'),
            (YELLOW, 'M9 6 H15 L16 7 H8 Z'),
            (YELLOW, 'M7 8 V17 L3 13.5 V11.5 Z'), (ORANGE, 'M17 8 V17 L21 13.5 V11.5 Z'),
            (WHITE, 'M8 8 H12 V12 H16 V14 L13 17 H8 Z'), (YELLOW, 'M13 8 L16 11 H13 Z'),
            (ORANGE, 'M8 18 H16 L15 19 H9 Z'), (YELLOW, 'M9 20 H15 V22 H9 Z')]
    else:
        r, parts = 7, [
            (WHITE, 'M12 8 V6 A4 4 0 0 1 20 6 V8 H18 V6 A2 2 0 0 0 14 6 V8 Z'),
            (YELLOW, 'M12 8 H20 L22 10 H10 Z'),
            (YELLOW, 'M9 11 V23 L4 18.5 V15.5 Z'), (ORANGE, 'M23 11 V23 L28 18.5 V15.5 Z'),
            (WHITE, 'M10 11 H16 V17 H22 V18 L17 23 H10 Z'), (YELLOW, 'M17 11 L22 16 H17 Z'),
            (ORANGE, 'M10 24 H22 L20 26 H12 Z'), (YELLOW, 'M12 27 H20 V29 H12 Z')]
    return [f'<rect width="{size}" height="{size}" rx="{r}" fill="{VIOLET}"/>'] + [path(c, d) for c, d in parts]

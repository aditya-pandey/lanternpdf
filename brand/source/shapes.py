"""The exact geometry of the Lantern PDF logo: only straight lines and parts of circles, no fonts, strokes or masks."""
import math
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
    """Folded from paper: the front is a page with a folded corner. The handle is exactly as wide as the flat top of the cap.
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
    sheet = poly([(a, t), (c, t), (c, k), (b, k), (b, u), (a, u)], trim)
    if i:
        sheet += ' ' + poly([(a + i, t + i), (c - i, t + i), (c - i, k + i), (b - i, k + i), (b - i, u - i), (a + i, u - i)])
    out.append(path(page, sheet, ' fill-rule="evenodd"' if i else ''))
    out.append(path(fold, poly([(b - flap, t), (b, t + flap), (b - flap, t + flap)], trim)))
    out.append(path(shade, poly([(a, u + gap), (b, u + gap), (x1, u + gap + slope), (x0, u + gap + slope)], trim)))
    y = u + 2 * gap + slope
    out.append(path(lit, poly([(x0, y), (x1, y), (x1, y + foot), (x0, y + foot)], trim)))
    return out


TILE = 'M58 0 H198 C236 0 256 20 256 58 V198 C256 236 236 256 198 256 H58 C20 256 0 236 0 198 V58 C0 20 20 0 58 0 Z'
SQUARE = 'M0 0 H256 V256 H0 Z'


# --- The lettering. Weight 27, capitals 148 high, small letters 108. The left edge is 0, the line it stands on is 0. ---
H, A, C, X = 13.5, 27, 148, 108


def letters():
    """Every letter as (outline, width). The arches of n and r repeat the handle of the lantern."""
    p = lambda x, y: f'{n(x)} {n(y)}'
    end = lambda dx, dy: f'a{H} {H} 0 0 1 {p(dx, dy)}'
    out = {
        'L': (f'M0 {H - C} {end(A, 0)} V{-A} H70 {end(0, A)} H{H} A{H} {H} 0 0 1 0 {-H} Z', 83.5),
        'n': (f'M0 {-H} V-54 A54 54 0 0 1 108 -54 V{-H} {end(-A, 0)} V-54 A27 27 0 0 0 27 -54 V{-H} {end(-A, 0)} Z', 108),
        'r': (f'M0 {-H} V-56 A52 52 0 0 1 52 -108 H55 {end(0, A)} H52 A25 25 0 0 0 27 -56 V{-H} {end(-A, 0)} Z', 68.5),
        't': (f'M16 -122 {end(A, 0)} V-108 H53.5 {end(0, A)} H43 V-35.5 A8.5 8.5 0 0 0 51.5 -27 H55.5 {end(0, A)} H51.5 A35.5 35.5 0 0 1 16 -35.5 V-81 H{H} {end(0, -A)} H16 Z', 69),
        'P': (f'M0 {-H} V{H - C} A{H} {H} 0 0 1 {H} {-C} H57.5 A49.5 49.5 0 0 1 57.5 -49 H27 V{-H} {end(-A, 0)} Z M27 -121 V-76 H57.5 A22.5 22.5 0 0 0 57.5 -121 Z', 107),
        'D': (f'M0 {H - C} A{H} {H} 0 0 1 {H} {-C} H47.5 A74 74 0 0 1 47.5 0 H{H} A{H} {H} 0 0 1 0 {-H} Z M27 -121 V-27 H47.5 A47 47 0 0 0 47.5 -121 Z', 121.5),
        'F': (f'M0 {-H} V{H - C} A{H} {H} 0 0 1 {H} {-C} H81.5 {end(0, A)} H27 V-88 H69.5 {end(0, A)} H27 V{-H} {end(-A, 0)} Z', 95),
    }
    # a: a ring and a stem. Where they meet, a circle that touches both turns the nick into a soft dip.
    f, cx, cy, sx = 12, 54, -54, 94.5
    def nick(sy, way):                              # centre of the circle that touches ring and stem end, and where it does so
        d, r1, r2 = math.dist((cx, cy), (sx, sy)), 54 + f, H + f
        along = (r1 * r1 - r2 * r2 + d * d) / (2 * d)
        off = math.sqrt(r1 * r1 - along * along)
        ux, uy = (sx - cx) / d, (sy - cy) / d
        k = (cx + ux * along + way * uy * off, cy + uy * along - way * ux * off)
        on = lambda o, r: (o[0] + (k[0] - o[0]) * r / math.dist(o, k), o[1] + (k[1] - o[1]) * r / math.dist(o, k))
        return on((cx, cy), 54), on((sx, sy), H)
    (r1, s1), (r2, s2) = nick(-94.5, 1), nick(-13.5, -1)
    out['a'] = (f'M{p(*r1)} A{f} {f} 0 0 0 {p(*s1)} A{H} {H} 0 0 1 108 -94.5 V-13.5 A{H} {H} 0 0 1 {p(*s2)} A{f} {f} 0 0 0 {p(*r2)} A54 54 0 1 1 {p(*r1)} Z '
                'M27 -54 A27 27 0 0 0 81 -54 A27 27 0 0 0 27 -54 Z', 108)
    # e: a ring with a thinner bar, so that the eye stays open
    up, low, end_ = -63, -43, math.radians(68)
    ky = low - H
    kx = 54 + math.sqrt(40.5 ** 2 - (ky + 54) ** 2)
    touch = (54 + (kx - 54) * 54 / 40.5, -54 + (ky + 54) * 54 / 40.5)
    at = lambda q, g: (54 + q * math.cos(g), -54 + q * math.sin(g))
    half = lambda y: math.sqrt(27 ** 2 - (y + 54) ** 2)
    out['e'] = (f'M{p(kx, low)} H{n(54 - half(low))} A27 27 0 0 0 {p(*at(27, end_))} A{H} {H} 0 0 1 {p(*at(54, end_))} A54 54 0 1 1 {p(*touch)} A{H} {H} 0 0 1 {p(kx, low)} Z '
                f'M{n(54 - half(up))} {up} H{n(54 + half(up))} A27 27 0 0 0 {n(54 - half(up))} {up} Z', 108)
    return out


GAPS = {'La': 11, 'an': 29, 'nt': 17, 'te': 14, 'er': 19, 'rn': 14, 'nP': 60, 'PD': 20, 'DF': 21}


def move(d, k, x, y):
    """Bakes size and place into a path, so that no transform is left in the files. Half circles are written as two
    quarters: with rounded numbers a single half circle comes out flat, and the two letters n would differ in height."""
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
    k, at, prev, shapes, words = cap_height / C, 0.0, '', letters(), ['', '']
    for i, ch in enumerate('LanternPDF'):
        at += GAPS.get(prev + ch, 0)
        d, w = shapes[ch]
        words[i >= 7] += ' ' + move(d, k, x + at * k, base)
        at, prev = at + w, ch
    return [path(first, words[0].strip()), path(second, words[1].strip())], x + at * k


# --- Tiny sizes: separate drawings on the pixel grid, because the big one would blur ---
def tiny(size):
    if size == 16:                                                 # handle, page and sides only
        r, parts = 3.5, [
            (WHITE, 'M6 4 V2 L7 1 H9 L10 2 V4 H9 V2 H7 V4 Z'),
            (YELLOW, 'M6 4 H10 L11 5 H5 Z'),
            (YELLOW, 'M4 6 V12 L2 10 V8 Z'), (ORANGE, 'M12 6 V12 L14 10 V8 Z'),
            (WHITE, 'M5 6 H8 V9 H11 V12 H5 Z'), (YELLOW, 'M9 6 L11 8 H9 Z'),
            (ORANGE, 'M5 13 H11 L10 14 H6 Z')]
    elif size == 24:
        r, parts = 5.25, [
            (WHITE, 'M9 6 V5 A3 3 0 0 1 15 5 V6 H13 V5 A1 1 0 0 0 11 5 V6 Z'),
            (YELLOW, 'M9 6 H15 L16 7 H8 Z'),
            (YELLOW, 'M7 8 V17 L3 13.5 V11.5 Z'), (ORANGE, 'M17 8 V17 L21 13.5 V11.5 Z'),
            (WHITE, 'M8 8 H12 V12 H16 V17 H8 Z'), (YELLOW, 'M13 8 L16 11 H13 Z'),
            (ORANGE, 'M8 18 H16 L15 19 H9 Z'), (YELLOW, 'M9 20 H15 V22 H9 Z')]
    else:
        r, parts = 7, [
            (WHITE, 'M12 8 V6 A4 4 0 0 1 20 6 V8 H18 V6 A2 2 0 0 0 14 6 V8 Z'),
            (YELLOW, 'M12 8 H20 L22 10 H10 Z'),
            (YELLOW, 'M9 11 V23 L4 18.5 V15.5 Z'), (ORANGE, 'M23 11 V23 L28 18.5 V15.5 Z'),
            (WHITE, 'M10 11 H16 V17 H22 V23 H10 Z'), (YELLOW, 'M17 11 L22 16 H17 Z'),
            (ORANGE, 'M10 24 H22 L20 26 H12 Z'), (YELLOW, 'M12 27 H20 V29 H12 Z')]
    return [f'<rect width="{size}" height="{size}" rx="{r}" fill="{VIOLET}"/>'] + [path(c, d) for c, d in parts]

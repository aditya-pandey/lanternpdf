/** The text engine of Lantern PDF SDK. See LICENSE.txt. */
type Matrix = [number, number, number, number, number, number];
/** A font file for the font that a file calls `name`: that very font, or one that looks like it. */
export interface Given {
    name: string;
    bytes: Uint8Array;
}
/** A font that would help. `letters` are those that the file lacks; with none, only the room between its letters is not known. `widths`: of the letters that are there, at a size of one. */
export interface Need {
    name: string;
    letters: string;
    family: 'Helvetica' | 'Times' | 'Courier';
    bold: boolean;
    italic: boolean;
    widths: Record<string, number>;
}
/** Why a line cannot be changed: it is the unseen text of a scan, it runs from top to bottom, its letters change their shape beside others, or nobody can tell what its letters are. */
export type Stuck = 'hidden' | 'vertical' | 'script' | 'unread';
export interface EditLine {
    /** Its place in the file, which tells it from others with the same words. */
    at: [number, number];
    text: string;
    /** From the measure of the line to the page as it is seen, in points from the top left corner. */
    frame: Matrix;
    /** Where a cursor can stand along the line: before each letter and behind the last one. */
    edges: number[];
    /** How far the letters reach above and below the line. */
    up: number;
    down: number;
    font: string;
    size: number;
    bold: boolean;
    italic: boolean;
    color: string;
    stuck?: Stuck;
}
/** New words for a line. `at` and `old` are those of the line, and with no `text` it goes away. */
export interface Change {
    page: number;
    at: [number, number];
    old: string;
    text: string;
}
/** `close`: some letters are from a similar font. `tight`: the text runs into what follows. `bared`: words left the colour behind them. `astray`: a link or a mark could not go along. */
export type Note = 'close' | 'tight' | 'bared' | 'astray';
/** What became of a change. Not `ok` when the line is not there, or when no font has the letters in `lacks`; then nothing was changed. */
export interface Told {
    ok: boolean;
    lacks: string;
    notes: Note[];
}
/** Every line of text on a page, from 0. Words that are drawn twice for a bold look are one. */
export declare function linesOf(bytes: Uint8Array, page: number): EditLine[];
/**
 * Makes changes one after another, each on what the ones before it left. Those that follow each other on one line are made as one.
 * `fonts` are used for letters that the file lacks, and
 * `needs` names those that would make it better. `only` gives back a file with nothing but that page.
 */
export declare function edit(bytes: Uint8Array, changes: readonly Change[], fonts?: Given[], only?: number): {
    bytes: Uint8Array<ArrayBuffer>;
    told: Told[];
    needs: Need[];
};
type Point = [x: number, y: number];
/** Four corners on the page as it is seen, in points from the top left corner. */
export type Corners = [Point, Point, Point, Point];
/** One thing that a watermark is made of: what it is, and where its middle lies on a page of that size. */
export interface Bit {
    is: string;
    x: number;
    y: number;
    width: number;
    height: number;
}
export interface Watermark {
    kind: 'text' | 'picture' | 'drawing';
    /** Its words, where they can be read. */
    text: string;
    /** The file calls it a watermark, or it looks like one: pale, turned or large. Letterheads and page frames are not. */
    likely: boolean;
    /** From 0. */
    pages: number[];
    /** Where each of `bits` lies on the first of its pages. */
    area: Corners[];
    /** It covers its pages. On one page alone that is a scan, or the page itself. */
    whole: boolean;
    /** What to hand over to take it off. */
    bits: Bit[];
}
/** A page that lost something, and where that was. */
export interface Gone {
    page: number;
    area: Corners[];
}
/** The watermarks of a file, the likely ones first. Behind them comes whatever else lies in the same place on many pages. */
export declare const watermarksOf: (bytes: Uint8Array) => Watermark[];
/** What lies at a place of a page, from the top left corner of the page as it is seen: the topmost first. Without what `off` tells, which was taken off already. */
export declare const watermarkAt: (bytes: Uint8Array, page: number, x: number, y: number, off?: readonly Bit[]) => Watermark[];
/** The file without them, and the pages that changed. */
export declare function withoutWatermarks(bytes: Uint8Array, bits: readonly Bit[]): {
    bytes: Uint8Array<ArrayBuffer>;
    gone: Gone[];
};
export {};

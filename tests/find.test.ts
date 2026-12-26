import { describe, expect, it } from 'vitest';
import { find, finder } from '../src/engine/find.ts';

const hits = (text: string, query: string) => find(text, query).map(([from, to]) => text.slice(from, to));

describe('finding words', () => {
  it('does not mind capitals, accents or the kind of quote', () => {
    expect(hits('Rent, RENT and rental', 'rent')).toEqual(['Rent', 'RENT', 'rent']);
    expect(hits('Le Café, a cafe', 'cafe')).toEqual(['Café', 'cafe']);
    expect(hits('Le Café, a cafe', 'CAFÉ')).toEqual(['Café', 'cafe']);
    expect(hits('the tenant’s “share”', `tenant's "share"`)).toEqual(['tenant’s “share”']);
    expect(hits('ﬁnal oﬃce', 'final')).toEqual(['ﬁnal']);
  });
  it('goes over the end of a line, with or without a hyphen', () => {
    expect(hits('one good\nturn', 'good turn')).toEqual(['good\nturn']);
    expect(hits('an exam\u00ad\nple of it', 'example')).toEqual(['exam\u00ad\nple']);
    expect(hits('a well\u00ad\nknown one, and well-known', 'well-known')).toEqual(['well\u00ad\nknown', 'well-known']);
    expect(hits('それぞれの\nコンテンツ', 'のコン')).toEqual(['の\nコン']);
  });
  it('finds a phrase with a hyphen of its own when another word in it was broken', () => {
    expect(hits('a long-term agree\u00adment about', 'long-term agreement')).toEqual(['long-term agree\u00adment']);
    expect(hits('a long\u00ad\nterm agree\u00ad\nment', 'long-term agreement')).toEqual(['long\u00ad\nterm agree\u00ad\nment']);
    expect(hits('agree\u00adment', '-')).toEqual(['\u00ad']);
    expect(hits('a (b-c) and [d-e]', '(b-c)')).toEqual(['(b-c)']);
  });
  it('tells every place once, also where one sign stands for several', () => {
    expect(find('Wait… and go.', '.').map(([from]) => from)).toEqual([4, 12]);
    expect(hits('ﬀ', 'f')).toEqual(['ﬀ']);
  });
  it('gets past empty lines, which PDFium writes as two line ends in a row', () => {
    expect(hits('one\n\n  \r\n two', 'one two')).toEqual(['one\n\n  \r\n two']);
    expect(hits('\n\n\n', 'a')).toEqual([]);
    expect(hits('exam\u00ad\r\n\r\nple', 'example')).toHaveLength(1);
  });
  it('keeps the signs that make other words in other scripts', () => {
    expect(hits('की का', 'की')).toEqual(['की']);
    expect(hits('שלום לכולם', 'לכולם')).toEqual(['לכולם']);
    expect(hits('각각 가', '가')).toHaveLength(3);
  });
  it('finds nothing for nothing, and does not read the query as a pattern', () => {
    expect(hits('anything', '')).toEqual([]);
    expect(hits('anything', '   ')).toEqual([]);
    expect(hits('1.5 and 125 (a)', '1.5')).toEqual(['1.5']);
    expect(hits('1.5 and 125 (a)', '(a)')).toEqual(['(a)']);
  });
  it('does not mind a space too many while someone is typing', () => {
    expect(hits('pay the rent.', ' rent ')).toEqual(['rent']);
    expect(hits('pay  the\t rent', 'pay the rent')).toEqual(['pay  the\t rent']);
  });
  it('counts letters outside the first plane right', () => {
    expect(hits('🚢🚢 ship 𝒜', 'ship')).toEqual(['ship']);
    expect(hits('aa🚢a', '🚢')).toEqual(['🚢']);
  });
  it('knows at once which pages to look at, and never leaves one out', () => {
    const pages = ['The Café\nopens', 'a well\u00ad\nknown exam\u00ad\nple', 'nothing', 'one\n\ntwo'];
    for (const words of ['cafe opens', 'example', 'well-known', 'wellknown', 'ONE two', 'zebra', ' ']) {
      const look = finder(words);
      expect(pages.map((p) => look(p))).toEqual(pages.map((p) => find(p, words)));
    }
  });
  it('is quick with a row of dashes too', () => {
    const start = performance.now();
    expect(find(`${'\u00ad'.repeat(70)} sum\n`.repeat(4), `${'-'.repeat(24)} total`)).toEqual([]);
    expect(find(`${'-'.repeat(70)} sum\n`.repeat(4), `${'-'.repeat(24)} total`)).toEqual([]);
    expect(performance.now() - start).toBeLessThan(60);
  });
  it('is quick on a long page', () => {
    const page = 'the tenant shall keep the premises in good order '.repeat(400);
    const start = performance.now();
    expect(find(page, 'premises')).toHaveLength(400);
    expect(performance.now() - start).toBeLessThan(60);
  });
});

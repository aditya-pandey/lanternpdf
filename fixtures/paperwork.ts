/** Files with form fields, bookmarks and signatures, and with things that only look like them. Two pages, page 2 says KEEP. */
import { FONT, KEEP, twoPages, type Body } from './tricky.ts';

const SIGNED = '<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached /ByteRange [0 10 20 30] /Contents <30820102> >>';
const BOX = '/Type /Annot /Subtype /Widget /Rect [40 300 240 320] /P 4 0 R';
const file = (catalog: string, more: Record<number, Body> = {}, page = ''): Uint8Array => twoPages(KEEP, FONT, more, { catalog, page, layers: '' });
const asForm = (fields: string, more = '') => `/AcroForm << /Fields [${fields}] ${more} >>`;
const HERE = '/Annots [10 0 R]';
const XFA: Body = { dict: '', data: '<xdp></xdp>' };

export interface Holds {
  signatures?: boolean;
  bookmarks?: boolean;
  attachments?: boolean;
  adobeOnly?: boolean;
  /** Pages with something to fill in, counted from 0. */
  fields?: number[];
}
export const paperwork: Record<string, [Uint8Array, Holds]> = {
  'nothing special': [file(''), {}],
  'an empty list of fields': [file(asForm('')), {}],
  'a field': [file(asForm('10 0 R'), { 10: `<< /FT /Tx /T (name) ${BOX} >>` }, HERE), { fields: [1] }],
  'a field the file has no list of': [file('', { 10: `<< /FT /Tx /T (name) ${BOX} >>` }, HERE), { fields: [1] }],
  'an empty box for a signature': [file(asForm('10 0 R'), { 10: `<< /FT /Sig /T (sign here) ${BOX} >>` }, HERE), { fields: [1] }],
  'a signature that was cleared': [file(asForm('10 0 R'), { 10: `<< /FT /Sig /T (sign here) /V << /Type /Sig /Contents <> >> ${BOX} >>` }, HERE), { fields: [1] }],
  'a signature': [file(asForm('10 0 R', '/SigFlags 3'), { 10: `<< /FT /Sig /T (a) /V 11 0 R ${BOX} >>`, 11: SIGNED }, HERE), { signatures: true }],
  'a signature inside a form': [file(asForm('12 0 R', '/SigFlags 3'), { 10: `<< /Parent 12 0 R /FT /Sig /T (a) /V 11 0 R ${BOX} >>`, 11: SIGNED, 12: '<< /T (form) /Kids [10 0 R] >>' }, HERE), { signatures: true }],
  'a signature whose box is a part of its field': [file(asForm('12 0 R', '/SigFlags 3'), { 10: `<< /Parent 12 0 R ${BOX} >>`, 11: SIGNED, 12: '<< /FT /Sig /T (a) /V 11 0 R /Kids [10 0 R] >>' }, HERE), { signatures: true }],
  'a signature nobody can see': [file(asForm('10 0 R', '/SigFlags 3'), { 10: '<< /FT /Sig /T (a) /V 11 0 R >>', 11: SIGNED }), { signatures: true }],
  'a signature the file has no list of': [file('', { 10: `<< /FT /Sig /T (a) /V 11 0 R ${BOX} >>`, 11: SIGNED }, HERE), { signatures: true }],
  'a certificate for the whole file': [file('/Perms << /DocMDP 11 0 R >>', { 11: SIGNED }), { signatures: true }],
  // Adobe adds this so that its free reader may fill a form in. Nobody signed anything.
  'only a permit for the reader': [file(`${asForm('')} /Perms << /UR3 11 0 R >>`, { 11: SIGNED }), {}],
  'a list of fields that runs in circles': [file(asForm('12 0 R'), { 12: '<< /T (a) /Kids [13 0 R] >>', 13: '<< /T (b) /Parent 12 0 R /Kids [12 0 R] >>' }), {}],
  'a form only Adobe can show': [file(`${asForm('', '/XFA 11 0 R')} /NeedsRendering true`, { 11: XFA }), { adobeOnly: true }],
  'a form that others can show too': [file(`${asForm('10 0 R', '/XFA 11 0 R')} /NeedsRendering true`, { 10: `<< /FT /Tx /T (name) ${BOX} >>`, 11: XFA }, HERE), { fields: [1] }],
  'an older form only Adobe can show': [file(asForm('', '/XFA 11 0 R'), { 11: XFA }), { adobeOnly: true }],
  'a form only Adobe can show, with a box of no size': [file(`${asForm('10 0 R', '/XFA 11 0 R')} /NeedsRendering true`, { 10: `<< /FT /Sig /T (a) ${BOX.replace(/\[.*\]/, '[0 0 0 0]')} >>`, 11: XFA }, HERE), { adobeOnly: true }],
  'a locked form': [file(asForm('10 0 R', '/XFA 11 0 R'), { 10: `<< /FT /Tx /T (name) /Ff 1 ${BOX} >>`, 11: XFA }, HERE), {}],
  'a field locked by the one above it': [file(asForm('12 0 R'), { 10: `<< /Parent 12 0 R ${BOX} >>`, 12: '<< /FT /Tx /T (name) /Ff 1 /Kids [10 0 R] >>' }, HERE), {}],
  'a button to print': [file(asForm('10 0 R'), { 10: `<< /FT /Btn /Ff 65536 /T (print) ${BOX} >>` }, HERE), {}],
  'a box to tick': [file(asForm('10 0 R'), { 10: `<< /FT /Btn /T (yes) ${BOX} >>` }, HERE), { fields: [1] }],
  'a hidden field': [file(asForm('10 0 R'), { 10: `<< /FT /Tx /T (name) /F 2 ${BOX} >>` }, HERE), {}],
  'bookmarks': [file('/Outlines 10 0 R', { 10: '<< /Type /Outlines /First 11 0 R /Last 11 0 R /Count 1 >>', 11: '<< /Title (One) /Parent 10 0 R /Dest [4 0 R /Fit] >>' }), { bookmarks: true }],
  'an empty list of bookmarks': [file('/Outlines 10 0 R', { 10: '<< /Type /Outlines /Count 0 >>' }), {}],
  'an attached file': [file('/Names << /EmbeddedFiles << /Names [(a.txt) 10 0 R] >> >>', { 10: '<< /Type /Filespec /F (a.txt) /EF << /F 11 0 R >> >>', 11: { dict: '/Type /EmbeddedFile', data: 'hello' } }), { attachments: true }],
};

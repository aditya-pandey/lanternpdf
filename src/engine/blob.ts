import type { ByteSource } from './pdfium.ts';

/** Reads a file piece by piece. Works only in workers, which is where all PDF work happens. */
export function blobSource(blob: Blob): ByteSource {
  const reader = new FileReaderSync();
  return { size: blob.size, read: (at, length) => new Uint8Array(reader.readAsArrayBuffer(blob.slice(at, at + length))) };
}

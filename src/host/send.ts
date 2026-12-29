/** Sharing through the browser. The window of the Mac app has it too, and that of the Windows app where Windows offers it. */
const pdf = (name: string, parts: BlobPart[]) => new File(parts, name, { type: 'application/pdf' });

/** Closing the window without choosing is no fault. */
async function hand(what: ShareData, otherwise: string): Promise<void> {
  try {
    await navigator.share(what);
  } catch (error) {
    const { name } = error as Error;
    // The press is forgotten when writing the marks into a copy took too long. That copy is kept, so the next press is quick enough.
    if (name === 'NotAllowedError' && what.files) throw new Error('The file is ready now. Press Share again.');
    if (name !== 'AbortError') throw new Error(otherwise);
  }
}

function can(what: ShareData): boolean {
  try {
    return !!navigator.canShare?.(what);
  } catch {
    return false;
  }
}

export const sending = {
  ...(can({ files: [pdf('a.pdf', ['%PDF'])] }) && { send: (name: string, file: Blob) => hand({ files: [pdf(name, [file])] }, 'This file could not be shared from here. Download it and share that.') }),
  ...(can({ text: 'a' }) && { sendWords: (text: string) => hand({ text }, 'These words could not be shared from here. Copy them instead.') }),
};

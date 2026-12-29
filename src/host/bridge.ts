/** Everything the app needs from the machine it runs on. Swap the shell by writing one more of these. */
export interface Arrived {
  name: string;
  /** The bytes as they are now. Later changes to the file on disk must not reach the result. */
  read(): Promise<Blob>;
  /** It is in the list of recent files already. */
  known?: boolean;
  /** Why it cannot be added, when the host knows that already. */
  refused?: string;
  /** Taken for the scanner. The phone may have closed the app while its camera was open, and hands the photo over later. */
  scan?: boolean;
  /** Only the phone has this photo. It keeps it until this is called: once the page has stored the photo, or nobody wants it any more. */
  done?(): void;
}

/** Where a photo comes from. `any` is the camera on devices that have one of their own, and files elsewhere. */
export type From = 'any' | 'files';

export interface HostBridge {
  readonly kind: 'web' | 'native';
  /** Whether `photograph` opens a camera, as on a phone. */
  readonly camera: boolean;
  /**
   * Files dropped, opened or shared into the app, including any that came before the page was ready.
   * `opened` means they were opened from outside, as with "Open with", and not put on the table by hand.
   */
  listen(onFiles: (files: Arrived[], opened: boolean) => void, onOver: (over: boolean) => void): Promise<void>;
  pick(): Promise<Arrived[]>;
  /** Has to be called right in the press of a button. Resolves to nothing when the person changed their mind. */
  photograph(from: From): Promise<Arrived[]>;
  /** Resolves to a sentence saying what happened, or null if the person changed their mind. */
  save(name: string, file: Blob): Promise<string | null>;
  /** The same for several files at once. */
  saveAll(files: { name: string; file: Blob }[]): Promise<string | null>;
  /** Hands finished files to other apps. Left out where the machine has no such thing, or where saving comes first. */
  share?(files: { name: string; file: Blob }[]): Promise<void>;
  /** Hands one file to another app, through the machine's own window for that. Has to be called right in the press of a button. Left out where there is none. */
  send?(name: string, file: Blob): Promise<void>;
  /** The same for words. */
  sendWords?(words: string): Promise<void>;
  /** Prints the pages that lie ready (`print.ts`). Left out where the window does that by itself. */
  printPages?(): Promise<void>;
  /** Prints a whole file. Where this is there, pages need not be made ready. */
  printFile?(name: string, file: Blob): Promise<void>;
  /** The way back of a phone. `handle` closes what lies on top, and says whether there was anything. */
  onBack?(handle: () => boolean): void;
  /** The file in the reader, or null when it is closed. The table does not keep that one, so a phone that closes the app has to. */
  reading?(file: Arrived | null): void;
  /** The page stopped twice in a row, so this time it starts without the last change. */
  careful?: boolean;
  /** What happened while the app was closed. */
  onNews?(say: (said: string) => void): void;
  /** Which app opens PDFs on this device. Left out in a browser, where a page has no say in it. */
  opener?: {
    isOurs(): Promise<boolean>;
    /** Asks the device, which asks the person. Resolves to what is left for them to do, or null. */
    make(): Promise<string | null>;
  };
  /** The fonts of this device, for letters that a file lacks. Left out where an app cannot have them. */
  fonts?: {
    /** Whether they can be read now. In a browser the person has to allow it first. */
    open(): Promise<boolean>;
    /** Asks for that. Has to be called right in the press of a button. */
    ask(): Promise<boolean>;
    /** The file with the font that a PDF calls `name`, or null. */
    find(name: string): Promise<Uint8Array | null>;
  };
  /** Opens a web address outside the app. Left out where an ordinary link does that by itself. */
  openLink?(url: string): Promise<void>;
}

export const supported = (name: string) => /\.(pdf|jpe?g|png)$/i.test(name);
/** What the scanner takes. Only some browsers can read the last three. */
export const isPhoto = (name: string) => /\.(jpe?g|png|heic|heif|webp)$/i.test(name);

export const loadHost = async (): Promise<HostBridge> =>
  __ANDROID__ ? (await import('./android.ts')).androidHost : __NATIVE__ ? (await import('./tauri.ts')).tauriHost : (await import('./web.ts')).webHost;

# The Android app

Lantern PDF for phones and tablets with Android 10 or later. It is the same page as on the web, in an app of its own that needs no internet and has no right to use it.

## How it is made

`src-android` holds the whole app: a manifest, an icon and seven small Java files. There is no Gradle, no Android Studio and no library.

| File | Job |
|---|---|
| `MainActivity.java` | The one screen. It keeps clear of the bars of the phone and replaces the page if Android closes it |
| `Site.java` | Hands the page its own files, and refuses everything else |
| `Files.java` | Files on their way in and out. The page asks through `Page`, and `src/host/android.ts` is the other end |
| `Saving.java` | Copies finished files to where the person wants them, and goes on when the screen is closed |
| `Pictures.java` | Turns HEIC and very large photos into JPEG |
| `Names.java` | Safe file names, kinds of files, and faults in words |
| `Lent.java` | Lends one file at a time to another app or to the camera |

What it promises, and what holds it up:

- **It cannot go online.** The app does not ask for the right to use the internet, so Android refuses every connection. `npm run android` fails if any permission turns up in the finished app.
- **It never sees the camera or your photos.** The phone's own camera app takes the picture and hands over that one. The phone's own window lets you choose files.
- **A save is finished first and placed second.** The whole PDF is ready before the window for saving opens. If Android closes the app while that window is open, the file is saved all the same. If anything goes wrong while it is copied, the app says so, at the next start if need be. An older file that you chose to replace is touched only once the new PDF is ready, and on the phone itself only if there is room for it.
- **A shared file is all another app gets.** It can read that one file, and cannot write to it or look at others.
- **A link is shown first.** Its address stands in a window of Android's own, and opens only when you say so.

## Build it

It needs three things from the internet, once. They lie in a folder beside the project called `android-tools`, or wherever `LANTERN_PDF_ANDROID_TOOLS` points. Nothing is installed into the Mac.

| What | From | Goes to |
|---|---|---|
| Java 25 for Macs with Apple silicon, as `.tar.gz` | adoptium.net (Temurin) | `jdk/Contents/Home` |
| `build-tools_r37_macosx.zip` | dl.google.com/android/repository | `sdk/build-tools/37.0.0` |
| `platform-36_r02.zip` | dl.google.com/android/repository | `sdk/platforms/android-36` |

Google's files come under the Android Software Development Kit licence.

`npm run android` builds the app into `release`. `npm run android -- --test` builds **Lantern PDF Test**, which stands beside the real one with its own name and its own files.

## Your key

Every Android app is signed. The signature says that an update comes from the same person as the app that is already there. So the key is yours to make, and you make it once:

```bash
mkdir -p -m 700 ~/Keys
```

```bash
../android-tools/jdk/Contents/Home/bin/keytool -genkeypair -storetype PKCS12 -keystore ~/Keys/lanternpdf.p12 -alias lanternpdf -keyalg RSA -keysize 4096 -validity 10950 -dname "CN=Lantern PDF"
```

It asks for a new password twice. `npm run android` asks for it each time it builds, and stores it nowhere.

- **Keep two copies of the file and the password**, outside this project. If the key is lost, no update can ever be installed over the app. People would have to remove it first, and lose what lies on their table.
- **Never share it.** Whoever has it can make something that phones take for Lantern PDF.
- Another place for the key: `LANTERN_PDF_KEY=/path/to/key.p12 npm run android`.

The name inside is `app.lanternpdf.android`. It can never change either, for the same reason.

## Put it on a phone

Send the APK to the phone, for example over USB or as a file, and tap it there. Android asks once whether the app you opened it with may install others. Allow it, and take that back afterwards.

By cable, for tests. This needs `adb`, which is in `platform-tools-latest-darwin.zip` from dl.google.com/android/repository. Put its folder on your `PATH`:

1. On the phone, open **Settings**, then **About phone**, and tap **Build number** seven times.
2. In **Settings**, **System**, **Developer options**, switch on **USB debugging**.
3. Connect the phone and allow this computer when the phone asks.
4. `adb devices` shows its number. Then `adb install release/Lantern-PDF-Android.apk`.

Switch USB debugging off again when you are done.

## What Google changes in 2027

Google wants to know who makes the apps that people install from outside its store. In December 2026 this holds only for some stores in Brazil, Indonesia, Singapore and Thailand. From January 2027 it is to reach every country and every way of installing, over several months. Read in December 2026, so look again before you give the app to others. By then there are these ways:

- By cable, as above, nothing changes.
- A person can allow unknown makers once in the settings, with a restart and a wait of 24 hours.
- A free account for makers, for up to 50 devices. It takes only app names that Google has never seen on any phone. So if you want this one, open it **before** you hand the app to anybody.
- A full account for $25, with proof of who you are.

## Check it

`node scripts/walk-android.mjs` uses the app on a phone the way a person does, together with a second app that shares files both ways. Build the test app first. It takes about ten minutes. Name one or more of `opener`, `in`, `out`, `cloud`, `crop`, `reader`, `edit`, `guard`, `scan` and `life` to walk only those.

It uses the phone that `adb devices` calls `emulator-5554`, or the one in `LANTERN_PDF_PHONE`. It touches only the two test apps and files called "LPwalk …".

A virtual phone needs `adb` as well, and two more files from dl.google.com/android/repository: `emulator-darwin_aarch64-16970787.zip` and `sys-img/android/arm64-v8a-36_r02.zip`. The last one, plain Android 16, has WebView 133, the oldest that the app accepts. So a walk there also proves that the oldest one works. For `scan`, start it with a picture of a paper on a darker ground in front of its camera: `-camera-back imagefile:paper.png`. The camera sees only the left middle of an upright picture, so the paper has to lie there, whole.

## What it cannot do

- **WebView has to be version 133 or later**, which is from early 2025. It updates itself through the app store. An older one gets a message that says so. Before version 130 the engine could not even start.
- Android decides which apps it offers for a file. A PDF that another app sends without a type and without its ending does not lead here under "Open with". Share and **Choose files** still work.
- If the app is closed or a place breaks off while a file is being copied there, the incomplete file is removed. If it was to replace an older file of yours, that one is no longer complete. The app says so. It never removes a file that is not the beginning of its own.
- It is not in any app store, so it does not update itself.

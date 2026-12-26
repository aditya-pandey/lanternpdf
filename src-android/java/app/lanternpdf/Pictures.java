package app.lanternpdf;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.ColorSpace;
import android.graphics.ImageDecoder;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/** Photos as the page can take them. WebView reads no HEIC, and a photo of 200 megapixels would fill 800 MB there. */
final class Pictures {
    /** No more than `scan.worker.ts` keeps of a photo anyway. */
    private static final double MOST = 16_000_000;

    private Pictures() {}

    /** The photo as a JPEG that stands upright and is not too large, or null when it is fine as it is or cannot be read. */
    static InputStream remade(Context context, Uri uri, boolean always) {
        BitmapFactory.Options look = new BitmapFactory.Options();
        look.inJustDecodeBounds = true;
        try (Files.Held from = Files.open(context.getContentResolver(), uri); InputStream in = from.file.createInputStream()) {
            BitmapFactory.decodeStream(in, null, look);
        } catch (IOException | RuntimeException e) {
            return null;
        }
        // Some cameras write HEIC, whatever the file is called.
        boolean plain = !always && ("image/jpeg".equals(look.outMimeType) || "image/png".equals(look.outMimeType));
        if (look.outWidth <= 0 || (plain && (double) look.outWidth * look.outHeight <= MOST)) return null;
        try (Files.Held from = Files.open(context.getContentResolver(), uri)) {
            Bitmap picture = ImageDecoder.decodeBitmap(ImageDecoder.createSource(() -> from.file), (decoder, info, source) -> {
                decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
                decoder.setTargetColorSpace(ColorSpace.get(ColorSpace.Named.SRGB));
                double by = Math.sqrt(MOST / ((double) info.getSize().getWidth() * info.getSize().getHeight()));
                if (by < 1) decoder.setTargetSize(Math.max(1, (int) (info.getSize().getWidth() * by)), Math.max(1, (int) (info.getSize().getHeight() * by)));
            });
            return passing(context, out -> {
                try {
                    if (!picture.compress(Bitmap.CompressFormat.JPEG, 95, out)) throw new IOException();
                } finally {
                    picture.recycle();
                }
            });
        } catch (IOException | RuntimeException | OutOfMemoryError e) {
            // The page tries it as it is, and says so if that fails too.
            return null;
        }
    }

    /** Puts a stream of unknown length into a file, so that it can be read fast and its length is known. */
    static InputStream whole(Context context, InputStream from) throws IOException {
        // Some streams never end. The phone needs its last half gigabyte itself, but a small file always gets a chance.
        long free = context.getCacheDir().getUsableSpace(), room = Math.max(free - 500_000_000L, Math.min(free / 2, 50_000_000L));
        return passing(context, out -> {
            try (InputStream in = from) {
                byte[] piece = new byte[1 << 16];
                long done = 0;
                for (int n; (n = in.read(piece)) >= 0; out.write(piece, 0, n)) if ((done += n) > room) throw new IOException("No space left");
            }
        });
    }

    private interface Filling {
        void into(OutputStream out) throws IOException;
    }

    /** A file without a name: it is there as long as it is open, and nothing of it stays behind, even if the app is closed meanwhile. */
    private static InputStream passing(Context context, Filling filling) throws IOException {
        File file = Lent.make(context, "passing");
        ParcelFileDescriptor both = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_WRITE);
        Lent.delete(file);
        try {
            filling.into(new FileOutputStream(both.getFileDescriptor()));
            Os.lseek(both.getFileDescriptor(), 0, OsConstants.SEEK_SET);
        } catch (IOException | RuntimeException e) {
            both.close();
            throw e;
        } catch (ErrnoException e) {
            both.close();
            throw new IOException(e);
        }
        return new ParcelFileDescriptor.AutoCloseInputStream(both);
    }
}

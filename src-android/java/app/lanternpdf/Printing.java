package app.lanternpdf;

import android.app.Activity;
import android.content.Context;
import android.net.Uri;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintDocumentInfo;
import android.print.PrintManager;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/** Hands a finished PDF to Android's own print window, as it is. */
final class Printing extends PrintDocumentAdapter {
    private final Context context;
    private final Uri file;
    private final String name;

    private Printing(Context context, Uri file) {
        this.context = context.getApplicationContext();
        this.file = file;
        this.name = file.getLastPathSegment();
    }

    /** Only an activity may do this, on its own thread. */
    static void start(Activity activity, Uri file) {
        Printing one = new Printing(activity, file);
        ((PrintManager) activity.getSystemService(Context.PRINT_SERVICE)).print(one.name, one, null);
    }

    @Override
    public void onLayout(PrintAttributes before, PrintAttributes now, CancellationSignal stop, LayoutResultCallback done, Bundle more) {
        if (stop.isCanceled()) done.onLayoutCancelled();
        else done.onLayoutFinished(new PrintDocumentInfo.Builder(name).setContentType(PrintDocumentInfo.CONTENT_TYPE_DOCUMENT).setPageCount(PrintDocumentInfo.PAGE_COUNT_UNKNOWN).build(), false);
    }

    @Override
    public void onWrite(PageRange[] pages, ParcelFileDescriptor target, CancellationSignal stop, WriteResultCallback done) {
        new Thread(() -> {
            try (InputStream in = context.getContentResolver().openInputStream(file); OutputStream out = new ParcelFileDescriptor.AutoCloseOutputStream(target)) {
                byte[] piece = new byte[1 << 16];
                for (int n; (n = in.read(piece)) > 0; ) {
                    if (stop.isCanceled()) {
                        done.onWriteCancelled();
                        return;
                    }
                    out.write(piece, 0, n);
                }
                done.onWriteFinished(new PageRange[] {PageRange.ALL_PAGES});
            } catch (IOException | RuntimeException e) {
                done.onWriteFailed("The file could not be read.");
            }
        }).start();
    }
}

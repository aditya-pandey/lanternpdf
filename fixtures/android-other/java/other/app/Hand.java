package other.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.StrictMode;
import java.util.ArrayList;

/** Hands files to the app named in `to`: `am start -n other.app/.Hand --es to PACKAGE --es files plain,pipe --es how send`. */
public final class Hand extends Activity {
    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        // Android keeps honest apps from handing over paths. This one is not honest.
        StrictMode.setVmPolicy(new StrictMode.VmPolicy.Builder().build());
        Intent ask = getIntent();
        ArrayList<Uri> uris = new ArrayList<>();
        for (String file : ask.getStringExtra("files").split(",")) uris.add(file.contains(":") ? Uri.parse(file) : Uri.parse("content://other.app.odd/" + file));
        String how = ask.getStringExtra("how"), type = ask.getStringExtra("type");
        Intent give = new Intent(how.equals("view") ? Intent.ACTION_VIEW : uris.size() > 1 ? Intent.ACTION_SEND_MULTIPLE : Intent.ACTION_SEND);
        give.setClassName(ask.getStringExtra("to"), "app.lanternpdf.MainActivity").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        if (how.equals("view")) {
            give.setDataAndType(uris.get(0), type);
        } else {
            give.setType(type);
            if (uris.size() > 1) give.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
            else give.putExtra(Intent.EXTRA_STREAM, uris.get(0));
            ClipData clip = ClipData.newRawUri(null, uris.get(0));
            for (Uri uri : uris.subList(1, uris.size())) clip.addItem(new ClipData.Item(uri));
            // Older apps leave this out, and Android then fills it in.
            if (!how.equals("old")) give.setClipData(clip);
        }
        startActivity(give);
        finish();
    }
}

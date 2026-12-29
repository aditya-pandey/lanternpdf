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
        String viewer = ask.getStringExtra("viewer");
        if (viewer != null) {
            // Only the app itself may switch its parts on and off.
            getPackageManager().setComponentEnabledSetting(new android.content.ComponentName(this, "other.app.View"),
                viewer.equals("on") ? android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_ENABLED : android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                android.content.pm.PackageManager.DONT_KILL_APP);
            finish();
            return;
        }
        ArrayList<Uri> uris = new ArrayList<>();
        for (String file : ask.getStringExtra("files").split(",")) uris.add(file.contains(":") ? Uri.parse(file) : Uri.parse("content://other.app.odd/" + file));
        String how = ask.getStringExtra("how"), type = ask.getStringExtra("type");
        Intent give = new Intent(how.startsWith("view") ? Intent.ACTION_VIEW : uris.size() > 1 ? Intent.ACTION_SEND_MULTIPLE : Intent.ACTION_SEND);
        give.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        // Otherwise Android chooses, or asks.
        if (!how.equals("view-any")) give.setClassName(ask.getStringExtra("to"), "app.lanternpdf.MainActivity");
        if (how.startsWith("view")) {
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

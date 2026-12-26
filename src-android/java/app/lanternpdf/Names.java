package app.lanternpdf;

import android.content.ActivityNotFoundException;
import java.io.FileNotFoundException;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/** Names of files as the page needs them, and faults in plain words. */
final class Names {
    private Names() {}

    /** The page goes by the end of a name. Many apps leave that out, or call a photo something WebView cannot read. */
    static String of(String name, String type) {
        String shown = safe(name == null || name.trim().isEmpty() ? "File" : name);
        String kind = kindOf(shown, type);
        if (kind == null) return shown;
        String end = kind.equals("pdf") ? "pdf" : kind.equals("png") ? "png" : "jpg";
        String has = endOf(shown);
        if (has.equals(end) || (end.equals("jpg") && has.equals("jpeg"))) return shown;
        boolean known = has.equals("pdf") || picture(has);
        return (known ? shown.substring(0, shown.length() - has.length() - 1) : shown) + "." + end;
    }

    /** Whether it is a picture that has to become a JPEG first. */
    static boolean remade(String name, String type) {
        String kind = kindOf(name, type);
        return kind != null && !kind.equals("pdf") && !kind.equals("png") && !kind.equals("jpeg");
    }

    /** `pdf`, `jpeg`, `png` or another kind of picture. Null when it is none of these. */
    static String kindOf(String name, String type) {
        String t = type == null ? "" : type.toLowerCase(Locale.ROOT);
        if (t.equals("application/pdf") || t.equals("application/x-pdf")) return "pdf";
        if (t.startsWith("image/") && !t.equals("image/*")) return t.equals("image/jpg") ? "jpeg" : t.substring(6);
        String end = name == null ? "" : endOf(name);
        if (end.equals("jpg")) return "jpeg";
        return end.equals("pdf") || picture(end) ? end : null;
    }

    /** What the first bytes of a file say it is, or null. */
    static String typeOf(byte[] first) {
        String said = new String(first, StandardCharsets.ISO_8859_1);
        if (said.startsWith("%PDF-")) return "application/pdf";
        if (said.startsWith("\u00ff\u00d8\u00ff")) return "image/jpeg";
        if (said.startsWith("\u0089PNG")) return "image/png";
        if (said.startsWith("RIFF") && said.startsWith("WEBP", 8)) return "image/webp";
        return said.startsWith("ftyphei", 4) || said.startsWith("ftypmif1", 4) ? "image/heic" : null;
    }

    private static boolean picture(String end) {
        return end.matches("jpe?g|png|heic|heif|webp|avif|gif|bmp");
    }

    private static String endOf(String name) {
        int dot = name.lastIndexOf('.');
        return dot < 0 ? "" : name.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    /** Without anything that means something in a path, and not longer than files may be. */
    static String safe(String name) {
        String plain = name.replaceAll("[\\p{Cntrl}/\\\\:*?\"<>|]", "-").trim();
        while (plain.startsWith(".")) plain = plain.substring(1);
        if (plain.isEmpty()) return "File";
        if (plain.length() <= 120) return plain;
        String end = endOf(plain);
        return end.isEmpty() || end.length() > 5 ? plain.substring(0, 120) : plain.substring(0, 119 - end.length()) + "." + end;
    }

    static boolean isFull(Throwable fault) {
        String said = String.valueOf(fault.getMessage());
        return said.contains("ENOSPC") || said.contains("No space left");
    }

    static String why(Throwable fault) {
        if (isFull(fault)) return "There is not enough room on this phone.";
        if (fault instanceof ActivityNotFoundException) return "This phone has no app for that.";
        if (fault instanceof FileNotFoundException) return "The file could not be opened there.";
        // Android's own words for it, such as "write failed: EPIPE (Broken pipe)", help nobody.
        if (String.valueOf(fault.getMessage()).matches(".*\\bE[A-Z]{2,} \\(.*")) return "The place it was going to stopped taking it.";
        if (fault instanceof SecurityException) return "Android did not allow it.";
        return fault.getMessage() == null ? "Something went wrong in Android." : fault.getMessage();
    }
}

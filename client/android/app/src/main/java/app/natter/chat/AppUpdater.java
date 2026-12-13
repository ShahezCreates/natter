package app.natter.chat;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONObject;

/**
 * Keeps the app on the newest build without reinstalling it by hand.
 *
 * Every build on main publishes three files to the "android-latest" release:
 * version.json (build number + a fingerprint of the native Android code),
 * pingd-web.zip (the app's screens) and pingd.apk.
 *
 * When only the screens changed, the app downloads pingd-web.zip and switches to it
 * (Capacitor's own "server base path"), with no installer at all. When the native
 * code changed, it downloads pingd.apk and opens Android's installer.
 */
final class AppUpdater {

    static final String RELEASE = "https://github.com/ShahezCreates/natter/releases/download/android-latest/";
    private static final String PREFS = "pingd.update";
    // Same names Capacitor uses for the web files it loads at start (Bridge.java).
    private static final String CAP_PREFS = "CapWebViewSettings";
    private static final String CAP_PATH = "serverBasePath";

    interface Progress { void on(int percent); }

    private AppUpdater() {}

    static String nativeHash(Context ctx) {
        return ctx.getString(R.string.native_hash);
    }

    static JSONObject latest() throws Exception {
        HttpURLConnection c = open(RELEASE + "version.json?t=" + System.currentTimeMillis());
        try (InputStream in = c.getInputStream()) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            copy(in, out, -1, null);
            return new JSONObject(out.toString("UTF-8"));
        } finally {
            c.disconnect();
        }
    }

    /** Downloads and unpacks the screens of a newer build, then loads them. */
    static void applyWeb(Context ctx, com.getcapacitor.Bridge bridge, int build, Progress p) throws Exception {
        File root = new File(ctx.getFilesDir(), "web");
        File dir = new File(root, "build-" + build);
        File tmp = new File(root, "tmp-" + build);
        deleteAll(tmp);
        if (!tmp.mkdirs()) throw new IOException("Can't make " + tmp);
        HttpURLConnection c = open(RELEASE + "pingd-web.zip?b=" + build);
        long size = c.getContentLengthLong();
        try (ZipInputStream zip = new ZipInputStream(new CountingStream(c.getInputStream(), size, p))) {
            String base = tmp.getCanonicalPath() + File.separator;
            ZipEntry e;
            while ((e = zip.getNextEntry()) != null) {
                File f = new File(tmp, e.getName());
                if (!f.getCanonicalPath().startsWith(base)) throw new IOException("Bad file in update: " + e.getName());
                if (e.isDirectory()) { f.mkdirs(); continue; }
                f.getParentFile().mkdirs();
                try (OutputStream out = new FileOutputStream(f)) { copy(zip, out, -1, null); }
            }
        } finally {
            c.disconnect();
        }
        if (!new File(tmp, "index.html").isFile()) throw new IOException("Update is missing index.html");
        deleteAll(dir);
        if (!tmp.renameTo(dir)) throw new IOException("Can't move update into place");

        // Remember it for the next start, then load it now.
        String old = ctx.getSharedPreferences(CAP_PREFS, Context.MODE_PRIVATE).getString(CAP_PATH, "");
        ctx.getSharedPreferences(CAP_PREFS, Context.MODE_PRIVATE).edit().putString(CAP_PATH, dir.getPath()).commit();
        prefs(ctx).edit().putString("pending", dir.getPath()).putInt("tries", 0).commit();
        bridge.setServerBasePath(dir.getPath());

        // Older downloaded builds are no longer needed.
        File[] all = root.listFiles();
        if (all != null) for (File f : all) {
            if (!f.equals(dir) && !f.getPath().equals(old)) deleteAll(f);
        }
    }

    /**
     * Called before Capacitor starts. If downloaded screens were opened and never
     * reported that they work, go back to the screens inside the APK.
     */
    static void guardStart(Context ctx) {
        SharedPreferences p = prefs(ctx);
        String pending = p.getString("pending", null);
        if (pending == null) return;
        int tries = p.getInt("tries", 0) + 1;
        if (tries > 1) {
            ctx.getSharedPreferences(CAP_PREFS, Context.MODE_PRIVATE).edit().putString(CAP_PATH, "").commit();
            p.edit().remove("pending").remove("tries").commit();
        } else {
            p.edit().putInt("tries", tries).commit();
        }
    }

    /** The screens started fine. */
    static void markGood(Context ctx) {
        prefs(ctx).edit().remove("pending").remove("tries").apply();
    }

    /** Downloaded screens that have not reported in yet, or null. */
    static String pending(Context ctx) {
        return prefs(ctx).getString("pending", null);
    }

    /** Go back to the screens inside the APK now and on the next start. */
    static void revert(Context ctx, com.getcapacitor.Bridge bridge) {
        ctx.getSharedPreferences(CAP_PREFS, Context.MODE_PRIVATE).edit().putString(CAP_PATH, "").commit();
        prefs(ctx).edit().remove("pending").remove("tries").commit();
        if (bridge != null) bridge.setServerAssetPath("public");
    }

    static File apkFile(Context ctx, int build) {
        return new File(new File(ctx.getCacheDir(), "updates"), "pingd-" + build + ".apk");
    }

    static void downloadApk(Context ctx, int build, Progress p) throws Exception {
        File f = apkFile(ctx, build);
        if (f.isFile() && f.length() > 0) return;
        File dir = f.getParentFile();
        deleteAll(dir);
        dir.mkdirs();
        File part = new File(dir, f.getName() + ".part");
        HttpURLConnection c = open(RELEASE + "pingd.apk?b=" + build);
        long size = c.getContentLengthLong();
        try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(part)) {
            copy(in, out, size, p);
        } finally {
            c.disconnect();
        }
        if (!part.renameTo(f)) throw new IOException("Can't save the download");
    }

    static boolean canInstall(Context ctx) {
        return Build.VERSION.SDK_INT < 26 || ctx.getPackageManager().canRequestPackageInstalls();
    }

    /** Android asks once: "Allow from this source". */
    static void openInstallPermission(Activity a) {
        Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + a.getPackageName()));
        a.startActivity(i);
    }

    /** Opens Android's installer on the downloaded APK. */
    static void install(Activity a, int build) {
        Uri uri = FileProvider.getUriForFile(a, a.getPackageName() + ".fileprovider", apkFile(a, build));
        Intent i = new Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        a.startActivity(i);
    }

    // ---- helpers ----

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static HttpURLConnection open(String url) throws IOException {
        // GitHub answers release downloads with a redirect to its file host.
        for (int hops = 0; hops < 5; hops++) {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(30000);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("Cache-Control", "no-cache");
            int code = c.getResponseCode();
            if (code >= 300 && code < 400) {
                String next = c.getHeaderField("Location");
                c.disconnect();
                if (next == null) break;
                url = new URL(new URL(url), next).toString();
                continue;
            }
            if (code != 200) {
                c.disconnect();
                throw new IOException("Update server answered " + code);
            }
            return c;
        }
        throw new IOException("Too many redirects");
    }

    private static void copy(InputStream in, OutputStream out, long size, Progress p) throws IOException {
        byte[] buf = new byte[64 * 1024];
        long done = 0;
        int last = -1, n;
        while ((n = in.read(buf)) > 0) {
            out.write(buf, 0, n);
            done += n;
            if (p != null && size > 0) {
                int pct = (int) (done * 100 / size);
                if (pct != last) { last = pct; p.on(pct); }
            }
        }
    }

    private static void deleteAll(File f) {
        if (f == null || !f.exists()) return;
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteAll(k);
        f.delete();
    }

    /** Reports download progress while the zip is being unpacked. */
    private static final class CountingStream extends BufferedInputStream {
        private final long size;
        private final Progress p;
        private long done;
        private int last = -1;

        CountingStream(InputStream in, long size, Progress p) {
            super(in, 64 * 1024);
            this.size = size;
            this.p = p;
        }

        @Override
        public synchronized int read(byte[] b, int off, int len) throws IOException {
            int n = super.read(b, off, len);
            if (n > 0) tick(n);
            return n;
        }

        @Override
        public synchronized int read() throws IOException {
            int n = super.read();
            if (n >= 0) tick(1);
            return n;
        }

        private void tick(int n) {
            done += n;
            if (p == null || size <= 0) return;
            int pct = (int) Math.min(100, done * 100 / size);
            if (pct != last) { last = pct; p.on(pct); }
        }
    }
}

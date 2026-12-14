package app.natter.chat;

import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;

/** Lets the web app talk to the native notifications. */
@CapacitorPlugin(name = "Pingd")
public class PingdPlugin extends Plugin {

    private static PingdPlugin instance;
    private static JSObject pending;

    @Override
    public void load() {
        instance = this;
        PingdNotifications.ensureChannels(getContext());
    }

    /** A tap on a notification (answer a call, open a chat). */
    static void deliver(JSObject action) {
        PingdPlugin p = instance;
        if (p != null && p.hasListeners("action")) p.notifyListeners("action", action);
        else pending = action;
    }

    /** Server address and sign-in, so Decline works while the app is closed. */
    @PluginMethod
    public void setSession(PluginCall call) {
        String server = call.getString("server");
        String token = call.getString("token");
        getContext().getSharedPreferences(PingdNotifications.PREFS, Context.MODE_PRIVATE).edit()
                .putString("server", server)
                .putString("token", token)
                .apply();
        call.resolve();
    }

    @PluginMethod
    public void takeAction(PluginCall call) {
        JSObject out = pending == null ? new JSObject() : pending;
        pending = null;
        call.resolve(out);
    }

    /** The app is showing this call itself: silence the notification. */
    @PluginMethod
    public void hideCall(PluginCall call) {
        PingdNotifications.hideCall(getContext(), call.getString("callId"));
        call.resolve();
    }

    /** What the push receiver last saw, for "Test notifications". */
    @PluginMethod
    public void pushDebug(PluginCall call) {
        android.content.SharedPreferences p = getContext().getSharedPreferences(PingdNotifications.PREFS, Context.MODE_PRIVATE);
        JSObject out = new JSObject();
        out.put("lastPushAt", p.getLong("lastPushAt", 0));
        out.put("lastPushKind", p.getString("lastPushKind", null));
        out.put("lastShowError", p.getString("lastShowError", null));
        out.put("notificationsEnabled", androidx.core.app.NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
        android.app.NotificationManager nm = getContext().getSystemService(android.app.NotificationManager.class);
        android.app.NotificationChannel ch = nm.getNotificationChannel(PingdNotifications.CH_MESSAGES);
        out.put("messagesChannelOn", ch == null || ch.getImportance() != android.app.NotificationManager.IMPORTANCE_NONE);
        android.app.NotificationChannel calls = nm.getNotificationChannel(PingdNotifications.CH_CALLS);
        out.put("callsChannelOn", calls == null || calls.getImportance() != android.app.NotificationManager.IMPORTANCE_NONE);
        call.resolve(out);
    }

    @PluginMethod
    public void fullScreenStatus(PluginCall call) {
        JSObject out = new JSObject();
        out.put("allowed", PingdNotifications.canUseFullScreen(getContext()));
        call.resolve(out);
    }

    @PluginMethod
    public void openFullScreenSettings(PluginCall call) {
        Intent i = Build.VERSION.SDK_INT >= 34
                ? new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + getContext().getPackageName()))
                : new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try { getContext().startActivity(i); } catch (Exception ignored) {}
        call.resolve();
    }

    // ---- In-app update (see AppUpdater) ----

    /** Which build is newest, and whether its native part matches this APK. */
    @PluginMethod
    public void checkUpdate(PluginCall call) {
        new Thread(() -> {
            try {
                JSONObject v = AppUpdater.latest();
                JSObject out = new JSObject();
                out.put("build", v.optInt("build", 0));
                out.put("sameNative", AppUpdater.nativeHash(getContext()).equals(v.optString("nativeHash")));
                out.put("apkBuild", apkBuild());
                call.resolve(out);
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()), e);
            }
        }).start();
    }

    /** Only the screens changed: download them and switch, no installer. */
    @PluginMethod
    public void applyWebUpdate(PluginCall call) {
        int build = call.getInt("build", 0);
        new Thread(() -> {
            try {
                AppUpdater.applyWeb(getContext(), getBridge(), build, this::progress);
                call.resolve();
                // If the new screens don't report in, go back to the ones in the APK.
                String path = AppUpdater.pending(getContext());
                new Handler(Looper.getMainLooper()).postDelayed(() -> {
                    if (path != null && path.equals(AppUpdater.pending(getContext()))) AppUpdater.revert(getContext(), getBridge());
                }, 25000);
            } catch (Exception e) {
                call.reject("Update failed: " + e.getMessage(), e);
            }
        }).start();
    }

    /** The screens loaded fine (called by every start of the web app). */
    @PluginMethod
    public void updateStarted(PluginCall call) {
        AppUpdater.markGood(getContext());
        call.resolve();
    }

    /** The native part changed: download the APK and open Android's installer. */
    @PluginMethod
    public void installApk(PluginCall call) {
        int build = call.getInt("build", 0);
        new Thread(() -> {
            try {
                AppUpdater.downloadApk(getContext(), build, this::progress);
                JSObject out = new JSObject();
                if (!AppUpdater.canInstall(getContext())) {
                    out.put("needsPermission", true);
                    AppUpdater.openInstallPermission(getActivity());
                } else {
                    AppUpdater.install(getActivity(), build);
                }
                call.resolve(out);
            } catch (Exception e) {
                call.reject("Update failed: " + e.getMessage(), e);
            }
        }).start();
    }

    private void progress(int percent) {
        JSObject o = new JSObject();
        o.put("percent", percent);
        notifyListeners("updateProgress", o);
    }

    private int apkBuild() {
        try {
            return (int) androidx.core.content.pm.PackageInfoCompat.getLongVersionCode(
                    getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0));
        } catch (Exception e) {
            return 0;
        }
    }
}

package app.natter.chat;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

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
}

package app.natter.chat;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;

/** Decline on the ringing notification: tells the server without opening the app. */
public class CallActionReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context ctx, Intent intent) {
        final String call = intent.getStringExtra(PingdNotifications.EXTRA_CALL);
        PingdNotifications.cancelCall(ctx, call);
        SharedPreferences prefs = ctx.getSharedPreferences(PingdNotifications.PREFS, Context.MODE_PRIVATE);
        final String server = prefs.getString("server", null);
        final String token = prefs.getString("token", null);
        if (call == null || server == null || token == null) return;
        final PendingResult result = goAsync();
        new Thread(() -> {
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(server + "/api/calls/" + URLEncoder.encode(call, "UTF-8") + "/decline").openConnection();
                c.setRequestMethod("POST");
                c.setConnectTimeout(15000);
                c.setReadTimeout(15000);
                c.setRequestProperty("authorization", "Bearer " + token);
                c.setRequestProperty("content-type", "application/json");
                c.setDoOutput(true);
                try (OutputStream out = c.getOutputStream()) { out.write("{}".getBytes("UTF-8")); }
                c.getResponseCode();
            } catch (Exception ignored) {
                // Offline: the call stops ringing for the caller when it times out.
            } finally {
                if (c != null) c.disconnect();
                result.finish();
            }
        }).start();
    }
}

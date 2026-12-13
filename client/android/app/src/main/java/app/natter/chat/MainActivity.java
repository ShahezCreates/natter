package app.natter.chat;

import android.content.Intent;
import android.os.Bundle;
import android.view.WindowManager;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSObject;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(PingdPlugin.class);
        // Undo a downloaded update that failed to open last time.
        AppUpdater.guardStart(this);
        super.onCreate(savedInstanceState);
        // Show over the lock screen and wake the display when a call notification opens the app.
        setShowWhenLocked(true);
        setTurnScreenOn(true);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        handleNotificationTap(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleNotificationTap(intent);
    }

    @Override
    public void onResume() {
        super.onResume();
        PingdNotifications.appVisible = true;
        PingdNotifications.clearChats(this);
    }

    @Override
    public void onPause() {
        PingdNotifications.appVisible = false;
        super.onPause();
    }

    private void handleNotificationTap(Intent intent) {
        if (intent == null) return;
        String action = intent.getStringExtra(PingdNotifications.EXTRA_ACTION);
        if (action == null) return;
        String call = intent.getStringExtra(PingdNotifications.EXTRA_CALL);
        String peer = intent.getStringExtra(PingdNotifications.EXTRA_PEER);
        if ("answer".equals(action)) PingdNotifications.cancelCall(this, call);
        JSObject o = new JSObject();
        o.put("action", action);
        if (call != null) o.put("callId", call);
        if (peer != null) o.put("peer", peer);
        PingdPlugin.deliver(o);
        intent.removeExtra(PingdNotifications.EXTRA_ACTION);
    }
}

package app.natter.chat;

import android.util.Log;
import androidx.annotation.NonNull;
import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

/**
 * Receives pingd's push messages even when the app is closed, and turns them
 * into notifications. Replaces the push plugin's own service (see the
 * manifest) but still hands everything to it, so new tokens reach the app.
 */
public class PushService extends MessagingService {

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        Map<String, String> d = message.getData();
        String kind = d.get("kind");
        try {
            if ("call".equals(kind)) {
                // While the app is on screen it rings itself.
                if (!PingdNotifications.appVisible) PingdNotifications.showIncomingCall(this, d);
            } else if ("call_end".equals(kind)) {
                PingdNotifications.cancelCall(this, d.get("callId"));
            } else if ("missed".equals(kind)) {
                PingdNotifications.showMissedCall(this, d);
            } else if ("message".equals(kind)) {
                PingdNotifications.showMessage(this, d);
            }
        } catch (Exception e) {
            Log.w("pingd", "Could not show notification", e);
        }
        super.onMessageReceived(message);
    }
}

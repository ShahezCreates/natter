package app.natter.chat;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Draws pingd's notifications from push data, the way a phone app does:
 * a ringing full-screen call with Answer and Decline, missed calls, and
 * messages stacked per chat.
 */
public final class PingdNotifications {

    static final String CH_CALLS = "pingd_calls";
    static final String CH_MESSAGES = "pingd_messages";
    static final String CH_MISSED = "pingd_missed_calls";

    static final String EXTRA_ACTION = "pingd_action";
    static final String EXTRA_CALL = "pingd_call";
    static final String EXTRA_PEER = "pingd_peer";
    static final String ACTION_DECLINE = "app.natter.chat.DECLINE_CALL";

    static final String TAG_CALL = "pingd-call";
    static final String TAG_CHAT = "pingd-chat";
    static final String TAG_MISSED = "pingd-missed";
    static final String GROUP_MESSAGES = "pingd-messages";

    static final String PREFS = "pingd";

    /** True while the app is open on the screen; it then shows calls and messages itself. */
    static volatile boolean appVisible = false;

    private static final long DEFAULT_RING_MS = 45_000;
    private static final Set<String> endedCalls = new LinkedHashSet<>();
    private static final Map<String, List<Line>> chatLines = new HashMap<>();
    private static final Map<String, Integer> missedCounts = new HashMap<>();

    private static final class Line {
        final String id;
        final String text;
        final long time;
        Line(String id, String text, long time) { this.id = id; this.text = text; this.time = time; }
    }

    private PingdNotifications() {}

    private static NotificationManager nm(Context ctx) {
        return ctx.getSystemService(NotificationManager.class);
    }

    static Uri ringtoneUri(Context ctx) {
        return Uri.parse("android.resource://" + ctx.getPackageName() + "/" + R.raw.ringtone);
    }

    static void ensureChannels(Context ctx) {
        NotificationManager nm = nm(ctx);
        if (nm.getNotificationChannel(CH_CALLS) == null) {
            NotificationChannel calls = new NotificationChannel(CH_CALLS, "Incoming calls", NotificationManager.IMPORTANCE_HIGH);
            calls.setDescription("Rings when someone calls you");
            calls.setSound(ringtoneUri(ctx), new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build());
            calls.enableVibration(true);
            calls.setVibrationPattern(new long[] {0, 1000, 1000});
            calls.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            calls.setBypassDnd(false);
            nm.createNotificationChannel(calls);
        }
        if (nm.getNotificationChannel(CH_MESSAGES) == null) {
            NotificationChannel msgs = new NotificationChannel(CH_MESSAGES, "Messages", NotificationManager.IMPORTANCE_HIGH);
            msgs.setDescription("New messages");
            msgs.enableVibration(true);
            msgs.setShowBadge(true);
            nm.createNotificationChannel(msgs);
        }
        if (nm.getNotificationChannel(CH_MISSED) == null) {
            NotificationChannel missed = new NotificationChannel(CH_MISSED, "Missed calls", NotificationManager.IMPORTANCE_DEFAULT);
            missed.setShowBadge(true);
            nm.createNotificationChannel(missed);
        }
    }

    static int callId(String callId) { return ("call:" + callId).hashCode(); }
    static int peerId(String peer) { return ("peer:" + peer).hashCode(); }

    static Intent openApp(Context ctx, String action, String callId, String peer) {
        Intent i = new Intent(ctx, MainActivity.class)
                .setAction(Intent.ACTION_VIEW + "." + action + "." + callId + "." + peer)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra(EXTRA_ACTION, action);
        if (callId != null) i.putExtra(EXTRA_CALL, callId);
        if (peer != null) i.putExtra(EXTRA_PEER, peer);
        return i;
    }

    private static PendingIntent activityPi(Context ctx, Intent i) {
        return PendingIntent.getActivity(ctx, i.getAction().hashCode(), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static long num(String s, long fallback) {
        try { return s == null ? fallback : Long.parseLong(s); } catch (NumberFormatException e) { return fallback; }
    }

    private static String nameOf(Map<String, String> d) {
        String t = d.get("title");
        return t == null || t.isEmpty() ? "Someone" : t;
    }

    // ---------- Calls ----------

    static void showIncomingCall(Context ctx, Map<String, String> d) {
        String call = d.get("callId");
        if (call == null) return;
        synchronized (endedCalls) { if (endedCalls.contains(call)) return; }
        long now = System.currentTimeMillis();
        long expiresAt = num(d.get("expiresAt"), num(d.get("sentAt"), now) + DEFAULT_RING_MS);
        if (expiresAt <= now) return; // arrived too late: the call has stopped ringing
        ensureChannels(ctx);

        String name = nameOf(d);
        String peer = d.containsKey("peer") ? d.get("peer") : d.get("from");
        boolean video = "video".equals(d.get("media"));

        PendingIntent ring = activityPi(ctx, openApp(ctx, "ring", call, peer));
        PendingIntent answer = activityPi(ctx, openApp(ctx, "answer", call, peer));
        Intent decline = new Intent(ctx, CallActionReceiver.class)
                .setAction(ACTION_DECLINE + "." + call)
                .putExtra(EXTRA_CALL, call);
        PendingIntent declinePi = PendingIntent.getBroadcast(ctx, (ACTION_DECLINE + call).hashCode(), decline,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        Person caller = new Person.Builder().setName(name).setImportant(true).build();
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CH_CALLS)
                .setSmallIcon(R.drawable.ic_stat_pingd)
                .setColor(0xFFE8A33D)
                .setContentTitle(name)
                .setContentText(video ? "Incoming video call" : "Incoming voice call")
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setAutoCancel(false)
                .setShowWhen(true)
                .setUsesChronometer(false)
                .setContentIntent(ring)
                .setFullScreenIntent(ring, true)
                .setTimeoutAfter(expiresAt - now)
                .addPerson(caller)
                .setStyle(NotificationCompat.CallStyle.forIncomingCall(caller, declinePi, answer).setIsVideo(video));
        Notification n;
        try {
            n = b.build();
            n.flags |= Notification.FLAG_INSISTENT; // keep ringing until answered, declined or stopped
            nm(ctx).notify(TAG_CALL, callId(call), n);
        } catch (RuntimeException e) {
            // Some Android versions refuse a call-style notification (e.g. when
            // full-screen permission is off). Ring with a plain one instead.
            android.util.Log.w("pingd", "Call style refused, using a plain call notification", e);
            b.setStyle(null)
                    .addAction(0, "Decline", declinePi)
                    .addAction(0, "Answer", answer);
            n = b.build();
            n.flags |= Notification.FLAG_INSISTENT;
            nm(ctx).notify(TAG_CALL, callId(call), n);
        }
    }

    static void cancelCall(Context ctx, String call) {
        if (call == null) return;
        synchronized (endedCalls) {
            endedCalls.add(call);
            while (endedCalls.size() > 50) endedCalls.remove(endedCalls.iterator().next());
        }
        nm(ctx).cancel(TAG_CALL, callId(call));
    }

    /** The app is on screen and showing this call: stop the notification's ringing without remembering it as ended. */
    static void hideCall(Context ctx, String call) {
        if (call != null) nm(ctx).cancel(TAG_CALL, callId(call));
    }

    static void showMissedCall(Context ctx, Map<String, String> d) {
        cancelCall(ctx, d.get("callId"));
        if (appVisible) return;
        ensureChannels(ctx);
        String peer = d.containsKey("peer") ? d.get("peer") : d.get("from");
        String name = nameOf(d);
        int count;
        synchronized (missedCounts) {
            count = (missedCounts.containsKey(peer) ? missedCounts.get(peer) : 0) + 1;
            missedCounts.put(peer, count);
        }
        String body = d.get("body") == null ? "Missed call" : d.get("body");
        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CH_MISSED)
                .setSmallIcon(R.drawable.ic_stat_pingd)
                .setColor(0xFFE8A33D)
                .setContentTitle(name)
                .setContentText(count > 1 ? count + " missed calls" : body)
                .setCategory(NotificationCompat.CATEGORY_MISSED_CALL)
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setAutoCancel(true)
                .setWhen(num(d.get("sentAt"), System.currentTimeMillis()))
                .setContentIntent(activityPi(ctx, openApp(ctx, "chat", null, peer)));
        nm(ctx).notify(TAG_MISSED, peerId(peer), b.build());
    }

    // ---------- Messages ----------

    static void showMessage(Context ctx, Map<String, String> d) {
        if (appVisible && !"1".equals(d.get("test"))) return;
        ensureChannels(ctx);
        String peer = d.containsKey("peer") ? d.get("peer") : d.get("from");
        if (peer == null) return;
        String name = nameOf(d);
        String text = d.get("body") == null ? "New message" : d.get("body");
        String id = d.get("id");
        long time = num(d.get("sentAt"), System.currentTimeMillis());

        List<Line> lines;
        synchronized (chatLines) {
            lines = chatLines.get(peer);
            if (lines == null) { lines = new ArrayList<>(); chatLines.put(peer, lines); }
            for (Line l : lines) if (id != null && id.equals(l.id)) return; // already shown
            lines.add(new Line(id, text, time));
            while (lines.size() > 8) lines.remove(0);
            lines = new ArrayList<>(lines);
        }

        Person me = new Person.Builder().setName("You").build();
        Person sender = new Person.Builder().setName(name).setKey(peer).build();
        NotificationCompat.MessagingStyle style = new NotificationCompat.MessagingStyle(me);
        for (Line l : lines) style.addMessage(l.text, l.time, sender);

        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CH_MESSAGES)
                .setSmallIcon(R.drawable.ic_stat_pingd)
                .setColor(0xFFE8A33D)
                .setContentTitle(name)
                .setContentText(lines.size() > 1 ? lines.size() + " new messages" : text)
                .setStyle(style)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setNumber(lines.size())
                .setAutoCancel(true)
                .setOnlyAlertOnce(false)
                .setWhen(time)
                .setGroup(GROUP_MESSAGES)
                .addPerson(sender)
                .setContentIntent(activityPi(ctx, openApp(ctx, "chat", null, peer)));
        nm(ctx).notify(TAG_CHAT, peerId(peer), b.build());
    }

    /** Opening the app clears message and missed-call notifications, like other chat apps. */
    static void clearChats(Context ctx) {
        synchronized (chatLines) { chatLines.clear(); }
        synchronized (missedCounts) { missedCounts.clear(); }
        NotificationManager nm = nm(ctx);
        for (StatusBarNotification s : nm.getActiveNotifications()) {
            if (TAG_CHAT.equals(s.getTag()) || TAG_MISSED.equals(s.getTag())) nm.cancel(s.getTag(), s.getId());
        }
    }

    static boolean canUseFullScreen(Context ctx) {
        return Build.VERSION.SDK_INT < 34 || nm(ctx).canUseFullScreenIntent();
    }
}

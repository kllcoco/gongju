package cn.llmjourney.english;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Iterator;
import java.util.Locale;

/**
 * 每天定时提醒：到了设定的时间（默认 20:30），如果今天还没学，就在通知栏说"有几张卡要复习"。
 * 提醒的开关和时间存在学习进度的 cfg 里（remind、remindH、remindM），页面每次保存后都会重排一次。
 */
public class Reminder extends BroadcastReceiver {
    private static final String CHANNEL = "daily";

    @Override
    public void onReceive(Context ctx, Intent intent) {
        try {
            JSONObject s = new JSONObject(Store.read(ctx));
            if (!studiedToday(s)) notify(ctx, dueCount(s));
        } catch (Exception ignored) {
            // 存档读不出来就不提醒
        }
        schedule(ctx);
    }

    /** 按存档里的设置排下一次提醒；关掉了就取消。 */
    static void schedule(Context ctx) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent pi = PendingIntent.getBroadcast(ctx, 1, new Intent(ctx, Reminder.class),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        am.cancel(pi);
        int h = 20, m = 30;
        boolean on = true;
        try {
            JSONObject cfg = new JSONObject(Store.read(ctx)).optJSONObject("cfg");
            if (cfg != null) {
                on = cfg.optBoolean("remind", true);
                h = cfg.optInt("remindH", 20);
                m = cfg.optInt("remindM", 30);
            }
        } catch (Exception ignored) {
            // 还没有存档：用默认值
        }
        if (!on) return;
        Calendar c = Calendar.getInstance();
        c.set(Calendar.HOUR_OF_DAY, h);
        c.set(Calendar.MINUTE, m);
        c.set(Calendar.SECOND, 0);
        c.set(Calendar.MILLISECOND, 0);
        if (c.getTimeInMillis() <= System.currentTimeMillis() + 1000) c.add(Calendar.DAY_OF_MONTH, 1);
        // 不要精确闹钟权限；系统可能推迟几分钟，对学习提醒没影响
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, c.getTimeInMillis(), pi);
    }

    private static boolean studiedToday(JSONObject s) {
        JSONObject days = s.optJSONObject("days");
        if (days == null) return false;
        JSONObject d = days.optJSONObject(new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date()));
        if (d == null) return false;
        return d.optInt("nt") + d.optInt("nd") + d.optInt("ns") + d.optInt("nm") + d.optInt("r") > 0;
    }

    private static int dueCount(JSONObject s) {
        JSONObject c = s.optJSONObject("c");
        if (c == null) return 0;
        Calendar end = Calendar.getInstance();
        end.set(Calendar.HOUR_OF_DAY, 23);
        end.set(Calendar.MINUTE, 59);
        long t = end.getTimeInMillis();
        int n = 0;
        for (Iterator<String> it = c.keys(); it.hasNext(); ) {
            JSONObject card = c.optJSONObject(it.next());
            if (card != null && card.optInt("st") > 0 && card.optLong("due") <= t) n++;
        }
        return n;
    }

    private static void notify(Context ctx, int due) {
        if (ctx.checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        nm.createNotificationChannel(new NotificationChannel(CHANNEL, "每日学习提醒", NotificationManager.IMPORTANCE_DEFAULT));
        PendingIntent open = PendingIntent.getActivity(ctx, 2, new Intent(ctx, MainActivity.class),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification n = new Notification.Builder(ctx, CHANNEL)
                .setSmallIcon(R.drawable.ic_fg)
                .setContentTitle("今天还没学英语")
                .setContentText(due > 0 ? "有 " + due + " 张卡到了复习时间，花 10 分钟过一遍" : "学几个新词吧，10 分钟就够")
                .setContentIntent(open)
                .setAutoCancel(true)
                .build();
        nm.notify(1, n);
    }
}

package cn.llmjourney.english;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** 开机、或者 App 更新以后，系统会清掉定时提醒，这里重新排上。 */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        String a = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(a) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) {
            Reminder.schedule(ctx);
        }
    }
}

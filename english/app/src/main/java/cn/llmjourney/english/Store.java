package cn.llmjourney.english;

import android.content.Context;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.Date;
import java.util.Locale;

/**
 * 学习进度存档：App 私有目录里的 english.json。
 * - 写的时候先写 english.json.tmp，写完再改名替换，中途断电也不会留下半个文件；
 * - 每天第一次保存前，把旧存档复制一份到 backups/english-日期.json，只留最近 7 份。
 */
final class Store {
    static final String FILE = "english.json";
    private static final int KEEP = 7;

    private Store() { }

    static synchronized String read(Context c) {
        File f = new File(c.getFilesDir(), FILE);
        if (!f.exists()) return "";
        try (InputStream in = new FileInputStream(f)) {
            return readAll(in);
        } catch (Exception e) {
            return "";
        }
    }

    /** 返回 "ok" 或者错误信息（页面会把错误信息显示出来）。 */
    static synchronized String write(Context c, String text) {
        File dir = c.getFilesDir();
        File f = new File(dir, FILE);
        File tmp = new File(dir, FILE + ".tmp");
        try {
            dailyBackup(c, f);
            try (FileOutputStream os = new FileOutputStream(tmp)) {
                os.write(text.getBytes(StandardCharsets.UTF_8));
                os.getFD().sync();
            }
            if (!tmp.renameTo(f)) return "改名失败";
            return "ok";
        } catch (Exception e) {
            return String.valueOf(e.getMessage());
        }
    }

    /** 另存一个文件（存档坏了时留底、导入备份前留底），不影响主存档。 */
    static synchronized void keep(Context c, String name, String text) {
        try (FileOutputStream os = new FileOutputStream(new File(c.getFilesDir(), name.replaceAll("[^A-Za-z0-9._-]", "_")))) {
            os.write(text.getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) {
        }
    }

    private static void dailyBackup(Context c, File f) throws Exception {
        if (!f.exists()) return;
        File dir = new File(c.getFilesDir(), "backups");
        if (!dir.exists() && !dir.mkdirs()) return;
        File today = new File(dir, "english-" + new SimpleDateFormat("yyyyMMdd", Locale.US).format(new Date()) + ".json");
        if (today.exists()) return;
        try (InputStream in = new FileInputStream(f); FileOutputStream os = new FileOutputStream(today)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
        }
        File[] all = dir.listFiles();
        if (all == null || all.length <= KEEP) return;
        Arrays.sort(all);                        // 文件名里是日期，按名字排就是按时间排
        for (int i = 0; i < all.length - KEEP; i++) //noinspection ResultOfMethodCallIgnored
            all[i].delete();
    }

    static String readAll(InputStream in) throws Exception {
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] buf = new byte[65536];
        int n;
        while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
        return new String(bo.toByteArray(), StandardCharsets.UTF_8);
    }
}

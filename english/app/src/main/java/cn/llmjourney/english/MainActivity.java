package cn.llmjourney.english;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ContentValues;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.speech.tts.TextToSpeech;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.JsResult;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * 一个全屏 WebView，加载 assets/www 里的离线页面。页面逻辑全在 app.js；
 * 这里只提供页面做不到的事（通过 window.AndroidBridge）：存档读写、朗读、导出到"下载"、选备份文件、通知权限、状态栏颜色。
 */
public class MainActivity extends Activity {
    private static final String HOME = "file:///android_asset/www/index.html";
    private static final int LIGHT = 0xFFF5F6F8;
    private static final int DARK = 0xFF161B22;
    private static final int PICK = 11;
    private static final int PERM = 7;
    private WebView web;
    private boolean loaded = false;
    private TextToSpeech tts;
    private boolean ttsReady = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        boolean night = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        web = new WebView(this);
        web.setBackgroundColor(night ? DARK : LIGHT);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        setContentView(web);
        applyBars(night);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setTextZoom(100);
        s.setAllowFileAccess(false);     // android_asset 不受这个开关影响
        s.setAllowContentAccess(false);

        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) { loaded = true; }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !"file".equals(request.getUrl().getScheme());   // 离线应用，不打开外部链接
            }
        });
        // WebView 默认不弹 confirm()，会直接当成"取消"；恢复备份要用它确认，所以这里用系统对话框接上
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onJsConfirm(WebView view, String url, String message, final JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setMessage(message)
                        .setPositiveButton("确定", new DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(DialogInterface d, int w) { result.confirm(); }
                        })
                        .setNegativeButton("取消", new DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(DialogInterface d, int w) { result.cancel(); }
                        })
                        .setOnCancelListener(new DialogInterface.OnCancelListener() {
                            @Override
                            public void onCancel(DialogInterface d) { result.cancel(); }
                        })
                        .show();
                return true;
            }
        });
        web.loadUrl(HOME);

        tts = new TextToSpeech(this, new TextToSpeech.OnInitListener() {
            @Override
            public void onInit(int status) {
                if (status == TextToSpeech.SUCCESS) {
                    int r = tts.setLanguage(Locale.US);
                    ttsReady = r != TextToSpeech.LANG_MISSING_DATA && r != TextToSpeech.LANG_NOT_SUPPORTED;
                    tts.setSpeechRate(0.9f);
                }
            }
        });
        Reminder.schedule(this);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (loaded) web.evaluateJavascript("window.__resume&&window.__resume()", null);
    }

    @Override
    protected void onDestroy() {
        if (tts != null) tts.shutdown();
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == PERM) {
            boolean ok = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            web.evaluateJavascript("window.__perm&&window.__perm(" + ok + ")", null);
        }
    }

    /** 选完备份文件回来：读出文字交给页面的 window.__import。 */
    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != PICK || resultCode != RESULT_OK || data == null || data.getData() == null) return;
        String text;
        try (InputStream in = getContentResolver().openInputStream(data.getData())) {
            text = in == null ? "" : Store.readAll(in);
        } catch (Exception e) {
            text = "";
        }
        web.evaluateJavascript("window.__import&&window.__import(" + JSONObject.quote(text) + ")", null);
    }

    private void applyBars(boolean dark) {
        Window w = getWindow();
        w.setStatusBarColor(dark ? DARK : LIGHT);
        w.setNavigationBarColor(dark ? DARK : LIGHT);
        int flags = dark ? 0 : (View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        w.getDecorView().setSystemUiVisibility(flags);
        if (web != null) web.setBackgroundColor(dark ? DARK : LIGHT);
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("(function(){try{return window.__back&&window.__back()?1:0}catch(e){return 0}})()", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String value) {
                if (!"1".equals(value)) finish();
            }
        });
    }

    private class Bridge {
        @JavascriptInterface
        public String load() { return Store.read(MainActivity.this); }

        @JavascriptInterface
        public String save(String json) {
            String r = Store.write(MainActivity.this, json);
            Reminder.schedule(MainActivity.this);
            return r;
        }

        @JavascriptInterface
        public void keep(String name, String text) { Store.keep(MainActivity.this, name, text); }

        @JavascriptInterface
        public void speak(final String text) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (ttsReady) {
                        tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "say");
                    } else {
                        web.evaluateJavascript("window.__noTts&&window.__noTts()", null);
                    }
                }
            });
        }

        /** 把备份存进手机的"下载"文件夹。 */
        @JavascriptInterface
        public String exportFile(String name, String text) {
            try {
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                v.put(MediaStore.MediaColumns.MIME_TYPE, "application/json");
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                Uri u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (u == null) return "fail";
                try (OutputStream os = getContentResolver().openOutputStream(u)) {
                    if (os == null) return "fail";
                    os.write(text.getBytes(StandardCharsets.UTF_8));
                }
                return "ok";
            } catch (Exception e) {
                return "fail";
            }
        }

        @JavascriptInterface
        public void pickImport() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType("*/*");
                    startActivityForResult(i, PICK);
                }
            });
        }

        @JavascriptInterface
        public void askNotify() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    if (checkSelfPermission("android.permission.POST_NOTIFICATIONS") == PackageManager.PERMISSION_GRANTED) {
                        web.evaluateJavascript("window.__perm&&window.__perm(true)", null);
                    } else {
                        requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, PERM);
                    }
                }
            });
        }

        @JavascriptInterface
        public void setDark(final boolean dark) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() { applyBars(dark); }
            });
        }
    }
}

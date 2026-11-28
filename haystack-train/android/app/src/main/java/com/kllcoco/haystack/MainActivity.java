package com.kllcoco.haystack;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.view.Window;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends Activity {
  private static final int PICK = 1001;
  private WebView web;
  private ValueCallback<Uri[]> fileCb;
  private boolean loaded = false;
  private final List<Uri> pending = new ArrayList<>();

  @Override protected void onCreate(Bundle b) {
    super.onCreate(b);
    requestWindowFeature(Window.FEATURE_NO_TITLE);
    web = new WebView(this);
    setContentView(web);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setAllowFileAccess(true);
    web.setWebViewClient(new WebViewClient() {
      @Override public void onPageFinished(WebView v, String url) { loaded = true; flush(); }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
        if (fileCb != null) fileCb.onReceiveValue(null);
        fileCb = cb;
        Intent i = new Intent(Intent.ACTION_GET_CONTENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("*/*");
        i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        try { startActivityForResult(Intent.createChooser(i, "选择 md 文件"), PICK); }
        catch (Exception e) { fileCb = null; return false; }
        return true;
      }
    });
    web.loadUrl("file:///android_asset/index.html");
    takeIntent(getIntent());
  }

  @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); takeIntent(i); }

  private void takeIntent(Intent i) {
    if (i == null) return;
    Uri u = null;
    if (Intent.ACTION_VIEW.equals(i.getAction())) u = i.getData();
    else if (Intent.ACTION_SEND.equals(i.getAction())) u = i.getParcelableExtra(Intent.EXTRA_STREAM);
    if (u != null) { pending.add(u); flush(); }
  }

  private void flush() {
    if (!loaded) return;
    for (Uri u : pending) {
      try {
        String js = "window.importText(" + JSONObject.quote(nameOf(u)) + "," + JSONObject.quote(readText(u)) + ")";
        web.evaluateJavascript(js, null);
      } catch (Exception e) { /* 读不了的文件跳过 */ }
    }
    pending.clear();
  }

  private String readText(Uri u) throws Exception {
    try (InputStream in = getContentResolver().openInputStream(u);
         BufferedReader r = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
      StringBuilder sb = new StringBuilder(); String line;
      while ((line = r.readLine()) != null) sb.append(line).append('\n');
      return sb.toString();
    }
  }

  private String nameOf(Uri u) {
    try (Cursor c = getContentResolver().query(u, null, null, null, null)) {
      if (c != null && c.moveToFirst()) {
        int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
        if (idx >= 0) return c.getString(idx);
      }
    } catch (Exception ignored) {}
    String p = u.getLastPathSegment();
    return p == null ? "导入的文件" : p;
  }

  @Override protected void onActivityResult(int req, int res, Intent data) {
    super.onActivityResult(req, res, data);
    if (req != PICK || fileCb == null) return;
    Uri[] out = null;
    if (res == RESULT_OK && data != null) {
      ClipData cd = data.getClipData();
      if (cd != null) {
        out = new Uri[cd.getItemCount()];
        for (int k = 0; k < cd.getItemCount(); k++) out[k] = cd.getItemAt(k).getUri();
      } else if (data.getData() != null) {
        out = new Uri[]{ data.getData() };
      }
    }
    fileCb.onReceiveValue(out);
    fileCb = null;
  }

  @SuppressWarnings("deprecation")
  @Override public void onBackPressed() {
    web.evaluateJavascript("window.appBack?window.appBack():false", v -> {
      if (!"true".equals(v)) MainActivity.super.onBackPressed();
    });
  }
}

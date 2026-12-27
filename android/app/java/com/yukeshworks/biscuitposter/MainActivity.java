package com.yukeshworks.biscuitposter;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.util.Log;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;


import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** A thin shell: the whole interface is assets/index.html. */
public class MainActivity extends Activity {
    private static final String ORIGIN = "https://biscuit-poster.app/";
    private static final int PICK = 1;
    private WebView web;
    private Eyes eyes; // loaded on first use
    private ValueCallback<Uri[]> picking;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.setBackgroundColor(0xFF0D0E12);
        FrameLayout root = new FrameLayout(this);
        root.addView(web);
        // Android 15 draws apps under the system bars and keyboard; keep clear of them.
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime() | WindowInsets.Type.displayCutout());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(root);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setTextZoom(100);
        web.addJavascriptInterface(new Bridge(), "Native");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                open(r.getUrl()); // links go to the browser or the Instagram app, never in here
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (picking != null) picking.onReceiveValue(null);
                picking = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("*/*")
                        .putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/*", "video/*"})
                        .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                try {
                    startActivityForResult(i, PICK);
                } catch (ActivityNotFoundException e) {
                    picking = null;
                    cb.onReceiveValue(null);
                    toast("No gallery app found");
                }
                return true;
            }
        });
        try (InputStream in = getAssets().open("index.html")) {
            web.loadDataWithBaseURL(ORIGIN, read(in), "text/html", "utf-8", null);
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    @Override
    protected void onActivityResult(int code, int result, Intent data) {
        if (code != PICK || picking == null) return;
        Uri[] uris = null;
        if (result == RESULT_OK && data != null) {
            ClipData many = data.getClipData();
            if (many != null) {
                uris = new Uri[many.getItemCount()];
                for (int i = 0; i < uris.length; i++) uris[i] = many.getItemAt(i).getUri();
            } else if (data.getData() != null) {
                uris = new Uri[]{data.getData()};
            }
        }
        picking.onReceiveValue(uris);
        picking = null;
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        web.evaluateJavascript("window.onAppResume && onAppResume()", null);
    }

    @Override
    protected void onPause() {
        web.onPause();
        super.onPause();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        web.evaluateJavascript("!!(window.onAppBack && onAppBack())", handled -> {
            if (!"true".equals(handled)) moveTaskToBack(true);
        });
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    private void open(Uri uri) {
        if (!"https".equals(uri.getScheme())) return;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (ActivityNotFoundException e) {
            toast("No browser found");
        }
    }

    private void toast(String text) {
        Toast.makeText(this, text, Toast.LENGTH_LONG).show();
    }

    private static String read(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    private final class Bridge {
        @JavascriptInterface
        public void copy(String text) {
            runOnUiThread(() -> getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Poster prompt", text)));
        }

        /** Looks at a JPEG with the bundled model, then calls window.onSeen(id, "{...}"), or onSeen(id, "") if it can't. */
        @JavascriptInterface
        public void describe(int id, String base64) {
            new Thread(() -> {
                String seen = "";
                try {
                    byte[] jpeg = Base64.decode(base64, Base64.DEFAULT);
                    synchronized (MainActivity.this) {
                        if (eyes == null) eyes = new Eyes(getAssets());
                        seen = eyes.look(BitmapFactory.decodeByteArray(jpeg, 0, jpeg.length)).toString();
                    }
                } catch (Exception | LinkageError | OutOfMemoryError e) {
                    Log.w("BiscuitPoster", "Could not read the picture", e);
                }
                String result = JSONObject.quote(seen);
                runOnUiThread(() -> web.evaluateJavascript("onSeen(" + id + "," + result + ")", null));
            }).start();
        }

        /** Asks Instagram whose token this is, then calls window.onInstagram({...}). */
        @JavascriptInterface
        public void checkInstagram(String token) {
            new Thread(() -> {
                String body;
                HttpURLConnection c = null;
                try {
                    c = (HttpURLConnection) new URL("https://graph.instagram.com/v23.0/me?fields=user_id,username&access_token=" + Uri.encode(token)).openConnection();
                    c.setConnectTimeout(15000);
                    c.setReadTimeout(20000);
                    InputStream in = c.getResponseCode() < 400 ? c.getInputStream() : c.getErrorStream();
                    body = in == null ? "" : read(in);
                } catch (IOException e) {
                    body = "{\"offline\":true}";
                } finally {
                    if (c != null) c.disconnect();
                }
                String arg = JSONObject.quote(body);
                runOnUiThread(() -> web.evaluateJavascript("onInstagram(" + arg + ")", null));
            }).start();
        }
    }
}

package com.aurora.daydrift;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.JsonReader;
import android.util.JsonToken;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.StringReader;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

public final class MainActivity extends Activity {
    private static final String PAGE = "https://appassets.androidplatform.net/index.html";
    private static final int OPEN_DOCUMENT = 1;
    private static final int CREATE_DOCUMENT = 2;
    private static final int MAX_BACKUP_BYTES = 48 * 1024 * 1024 + 1024;
    private static final String CSP = "default-src 'none'; script-src 'unsafe-inline'; "
            + "style-src 'unsafe-inline'; img-src data: blob:; "
            + "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

    private final ExecutorService backupWorker = Executors.newSingleThreadExecutor();
    private final AtomicBoolean backupInProgress = new AtomicBoolean();
    private WebView webView;
    private ValueCallback<Uri[]> openCallback;
    private byte[] pendingBackup;
    private boolean backPending;

    @Override
    public void onCreate(Bundle state) {
        setTheme(R.style.AppTheme);
        super.onCreate(state);
        webView = new WebView(this);
        webView.setBackgroundColor(getColor(R.color.paper));
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        webView.setWebViewClient(new LocalPageClient());
        webView.setWebChromeClient(new DocumentChooser());
        webView.addJavascriptInterface(new BackupBridge(), "DaydriftAndroid");
        setContentView(webView);
        webView.loadUrl(PAGE);
    }

    private final class LocalPageClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return true;
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            if (request.isForMainFrame() && "GET".equals(request.getMethod())
                    && PAGE.equals(request.getUrl().toString())) {
                try {
                    Map<String, String> headers = new HashMap<>();
                    headers.put("Content-Security-Policy", CSP);
                    headers.put("Cache-Control", "no-store");
                    return new WebResourceResponse("text/html", "UTF-8", 200, "OK",
                            headers, getAssets().open("index.html"));
                } catch (IOException error) {
                    return emptyResponse(500, "Internal Server Error");
                }
            }
            return emptyResponse(403, "Forbidden");
        }
    }

    private static WebResourceResponse emptyResponse(int status, String reason) {
        return new WebResourceResponse("text/plain", "UTF-8", status, reason,
                Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
    }

    private final class DocumentChooser extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                FileChooserParams params) {
            if (openCallback != null || backupInProgress.get()
                    || params.getMode() != FileChooserParams.MODE_OPEN) {
                callback.onReceiveValue(null);
                return true;
            }
            String[] types = params.getAcceptTypes();
            boolean photo = Arrays.asList(types).contains("image/*");
            boolean backup = Arrays.stream(types).anyMatch(
                    type -> type.contains("application/json") || type.contains(".json"));
            if (!photo && !backup) {
                callback.onReceiveValue(null);
                return true;
            }

            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, false);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            intent.setType(photo ? "image/*" : "*/*");
            openCallback = callback;
            try {
                startActivityForResult(intent, OPEN_DOCUMENT);
            } catch (ActivityNotFoundException | SecurityException error) {
                completeOpen(null);
                toast("无法打开系统文件选择器。");
            }
            return true;
        }
    }

    private void completeOpen(Uri uri) {
        ValueCallback<Uri[]> callback = openCallback;
        openCallback = null;
        if (callback != null) {
            callback.onReceiveValue(uri == null ? null : new Uri[]{uri});
        }
    }

    private final class BackupBridge {
        @JavascriptInterface
        public void saveBackup(String json) {
            if (!backupInProgress.compareAndSet(false, true)) {
                return;
            }
            if (json == null || json.isEmpty() || json.length() > MAX_BACKUP_BYTES) {
                postBackupResult("invalid");
                return;
            }
            backupWorker.execute(() -> {
                byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
                if (bytes.length > MAX_BACKUP_BYTES || !isDaydriftBackup(json)) {
                    postBackupResult("invalid");
                    return;
                }
                runOnUiThread(() -> chooseBackupDestination(bytes));
            });
        }
    }

    private static boolean isDaydriftBackup(String json) {
        try (JsonReader reader = new JsonReader(new StringReader(json))) {
            boolean format = false;
            boolean version = false;
            boolean entries = false;
            reader.beginObject();
            while (reader.hasNext()) {
                switch (reader.nextName()) {
                    case "format":
                        if (format || reader.peek() != JsonToken.STRING
                                || !"Daydrift".equals(reader.nextString())) {
                            return false;
                        }
                        format = true;
                        break;
                    case "version":
                        if (version || reader.peek() != JsonToken.NUMBER
                                || !"1".equals(reader.nextString())) {
                            return false;
                        }
                        version = true;
                        break;
                    case "entries":
                        if (entries || reader.peek() != JsonToken.BEGIN_ARRAY) {
                            return false;
                        }
                        reader.skipValue();
                        entries = true;
                        break;
                    default:
                        reader.skipValue();
                }
            }
            reader.endObject();
            return format && version && entries && reader.peek() == JsonToken.END_DOCUMENT;
        } catch (IOException | IllegalStateException error) {
            return false;
        }
    }

    private void chooseBackupDestination(byte[] bytes) {
        if (isFinishing() || isDestroyed() || openCallback != null) {
            finishBackup("cancelled");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        intent.setType("application/json");
        intent.putExtra(Intent.EXTRA_TITLE, "Daydrift-" + java.time.LocalDate.now() + ".json");
        pendingBackup = bytes;
        try {
            startActivityForResult(intent, CREATE_DOCUMENT);
        } catch (ActivityNotFoundException | SecurityException error) {
            pendingBackup = null;
            finishBackup("error");
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        if (uri != null && !"content".equals(uri.getScheme())) {
            uri = null;
        }
        if (request == OPEN_DOCUMENT) {
            completeOpen(uri);
        } else if (request == CREATE_DOCUMENT) {
            byte[] bytes = pendingBackup;
            pendingBackup = null;
            if (uri == null) {
                finishBackup("cancelled");
            } else if (bytes == null) {
                finishBackup("error");
            } else {
                Uri destination = uri;
                backupWorker.execute(() -> writeBackup(destination, bytes));
            }
        }
    }

    private void writeBackup(Uri destination, byte[] bytes) {
        try (OutputStream stream = getContentResolver().openOutputStream(destination, "wt")) {
            if (stream == null) {
                throw new IOException("Document provider did not open the stream");
            }
            stream.write(bytes);
        } catch (IOException | RuntimeException error) {
            postBackupResult("error");
            return;
        }
        postBackupResult("success");
    }

    private void postBackupResult(String status) {
        runOnUiThread(() -> finishBackup(status));
    }

    private void finishBackup(String status) {
        backupInProgress.set(false);
        if (isFinishing() || isDestroyed()) {
            return;
        }
        switch (status) {
            case "success": toast("备份已保存。"); break;
            case "cancelled": toast("已取消保存。"); break;
            case "invalid": toast("备份格式无效或超过容量上限。"); break;
            default: toast("保存失败，请重试。");
        }
        webView.evaluateJavascript("typeof window.onDaydriftBackupResult === 'function' && "
                + "window.onDaydriftBackupResult(" + JSONObject.quote(status) + ")", null);
    }

    private void toast(String text) {
        Toast.makeText(this, text, Toast.LENGTH_SHORT).show();
    }

    @Override
    public void onBackPressed() {
        if (backPending) {
            return;
        }
        backPending = true;
        webView.evaluateJavascript("typeof window.onDaydriftBack === 'function' && "
                + "window.onDaydriftBack() === true", handled -> {
            backPending = false;
            if (!"true".equals(handled) && !isFinishing() && !isDestroyed()) {
                finish();
            }
        });
    }

    @Override
    protected void onDestroy() {
        completeOpen(null);
        pendingBackup = null;
        backupWorker.shutdown();
        webView.removeJavascriptInterface("DaydriftAndroid");
        webView.destroy();
        super.onDestroy();
    }
}

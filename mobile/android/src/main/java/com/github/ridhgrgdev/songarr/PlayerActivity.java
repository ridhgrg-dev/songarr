package com.github.ridhgrgdev.songarr;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import android.widget.Toolbar;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;
import java.net.URI;
import java.util.Locale;

public final class PlayerActivity extends Activity {
    private WebView player;
    private View errorView;
    private AlertDialog connectDialog;
    private OnBackInvokedCallback backCallback;
    private String server = "";

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            backCallback = () -> {
                if (player != null && player.canGoBack()) {
                    player.goBack();
                } else {
                    finish();
                }
            };
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    OnBackInvokedDispatcher.PRIORITY_DEFAULT, backCallback);
        }
        server = getPreferences(MODE_PRIVATE).getString("server", "");
        openPlayer();
        if (server.isEmpty()) showConnect();
    }

    private static String origin(String value) {
        try {
            URI url = URI.create(value.trim());
            String path = url.getRawPath();
            if (!"https".equalsIgnoreCase(url.getScheme()) || url.getHost() == null ||
                    url.getRawUserInfo() != null || url.getRawQuery() != null ||
                    url.getRawFragment() != null || (!path.isEmpty() && !path.equals("/")) ||
                    url.getPort() == 0 || url.getPort() > 65535) {
                return "";
            }
            String port = url.getPort() > 0 && url.getPort() != 443 ? ":" + url.getPort() : "";
            return "https://" + url.getHost().toLowerCase(Locale.ROOT) + port;
        } catch (IllegalArgumentException ex) {
            return "";
        }
    }

    private boolean sameServer(Uri url) {
        return !server.isEmpty() && url.getEncodedAuthority() != null &&
                server.equals(origin(url.getScheme() + "://" + url.getEncodedAuthority()));
    }

    private void openExternal(Uri url, String fallbackMessage) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException ex) {
            Toast.makeText(PlayerActivity.this, fallbackMessage, Toast.LENGTH_LONG).show();
        }
    }

    private void showLoadError() {
        if (player != null) player.setVisibility(View.GONE);
        if (errorView != null) errorView.setVisibility(View.VISIBLE);
    }

    private void hideLoadError() {
        if (errorView != null) errorView.setVisibility(View.GONE);
        if (player != null) player.setVisibility(View.VISIBLE);
    }

    private void reloadPlayer() {
        if (server.isEmpty()) {
            showConnect();
            return;
        }
        if (player == null) {
            openPlayer();
            return;
        }
        boolean wasError = errorView != null && errorView.getVisibility() == View.VISIBLE;
        hideLoadError();
        if (wasError || player.getUrl() == null || player.getUrl().isEmpty()) {
            player.loadUrl(server + "/listen?client=embedded");
        } else {
            player.reload();
        }
    }

    private View buildErrorView() {
        int pad = (int) (24 * getResources().getDisplayMetrics().density);
        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setGravity(Gravity.CENTER);
        container.setPadding(pad, pad, pad, pad);
        container.setVisibility(View.GONE);

        TextView title = new TextView(this);
        title.setText("Could not open SongArr");
        title.setTextColor(Color.WHITE);
        title.setTextSize(20f);
        title.setGravity(Gravity.CENTER);
        container.addView(title);

        TextView message = new TextView(this);
        message.setText("Check your network connection and the server address.");
        message.setTextColor(Color.rgb(180, 190, 208));
        message.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams messageParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        messageParams.topMargin = pad / 3;
        messageParams.bottomMargin = pad;
        container.addView(message, messageParams);

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.setGravity(Gravity.CENTER);

        Button retry = new Button(this);
        retry.setText("Try again");
        retry.setOnClickListener(v -> reloadPlayer());
        actions.addView(retry);

        Button change = new Button(this);
        change.setText("Change server");
        change.setOnClickListener(v -> showConnect());
        LinearLayout.LayoutParams changeParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        changeParams.leftMargin = pad / 2;
        actions.addView(change, changeParams);

        container.addView(actions);
        return container;
    }

    private void openPlayer() {
        if (player != null) {
            ViewGroup parent = (ViewGroup) player.getParent();
            if (parent != null) parent.removeView(player);
            player.destroy();
            player = null;
        }

        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setBackgroundColor(Color.rgb(5, 8, 16));
        layout.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                Insets bars = insets.getInsets(
                        WindowInsets.Type.systemBars()
                                | WindowInsets.Type.displayCutout()
                                | WindowInsets.Type.ime());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsets.CONSUMED;
            }
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });

        Toolbar tools = new Toolbar(this);
        tools.getMenu().add("Change server").setOnMenuItemClickListener(item -> {
            showConnect();
            return true;
        });
        tools.getMenu().add("Reload player").setOnMenuItemClickListener(item -> {
            reloadPlayer();
            return true;
        });
        LinearLayout.LayoutParams toolbarSize = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        toolbarSize.gravity = Gravity.END;
        layout.addView(tools, toolbarSize);

        FrameLayout content = new FrameLayout(this);

        player = new WebView(this);
        player.setBackgroundColor(Color.TRANSPARENT);
        player.getSettings().setJavaScriptEnabled(true);
        player.getSettings().setDomStorageEnabled(true);
        player.getSettings().setAllowFileAccess(false);
        player.getSettings().setAllowContentAccess(false);
        player.getSettings().setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        player.getSettings().setMediaPlaybackRequiresUserGesture(false);
        player.setWebChromeClient(new WebChromeClient());
        player.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!request.isForMainFrame()) {
                    String scheme = url.getScheme();
                    return !("https".equalsIgnoreCase(scheme) || "about".equalsIgnoreCase(scheme));
                }
                if (!sameServer(url)) {
                    String scheme = url.getScheme();
                    if ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) {
                        openExternal(url, "Install a browser to open this link.");
                    }
                    return true;
                }
                if ("/auth/link".equals(url.getPath()) || "/setup".equals(url.getPath())) {
                    openExternal(url, "Install a browser to sign in.");
                    return true;
                }
                return false;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (view == player && request != null && request.isForMainFrame()) {
                    showLoadError();
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (view != player) return false;
                openPlayer();
                return true;
            }
        });

        errorView = buildErrorView();
        content.addView(player, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        content.addView(errorView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        layout.addView(content, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        setContentView(layout);
        if (!server.isEmpty()) player.loadUrl(server + "/listen?client=embedded");
    }

    private void showConnect() {
        if (connectDialog != null && connectDialog.isShowing()) {
            connectDialog.dismiss();
        }
        boolean initialSetup = server.isEmpty();
        EditText address = new EditText(this);
        address.setSingleLine();
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setHint("https://music.example.com");
        address.setText(server);
        FrameLayout input = new FrameLayout(this);
        int margin = (int) (24 * getResources().getDisplayMetrics().density);
        input.setPadding(margin, 0, margin, 0);
        input.addView(address);
        AlertDialog.Builder builder = new AlertDialog.Builder(this)
                .setTitle("Connect to SongArr")
                .setMessage("Enter your SongArr server’s HTTPS address.")
                .setView(input)
                .setCancelable(!initialSetup)
                .setPositiveButton("Connect", null);
        if (!initialSetup) {
            builder.setNegativeButton("Cancel", null);
        }
        AlertDialog dialog = builder.create();
        dialog.setOnShowListener(event -> dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(button -> {
            String newServer = origin(address.getText().toString());
            if (newServer.isEmpty()) {
                address.setError("Enter a valid HTTPS server address.");
                return;
            }
            getPreferences(MODE_PRIVATE).edit().putString("server", newServer).apply();
            server = newServer;
            dialog.dismiss();
            openPlayer();
        }));
        dialog.setOnDismissListener(d -> {
            if (connectDialog == d) connectDialog = null;
        });
        connectDialog = dialog;
        dialog.show();
    }

    @Override
    protected void onStop() {
        super.onStop();
        CookieManager.getInstance().flush();
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        if (player != null && player.canGoBack()) player.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && backCallback != null) {
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(backCallback);
            backCallback = null;
        }
        if (connectDialog != null) {
            connectDialog.dismiss();
            connectDialog = null;
        }
        if (player != null) {
            ViewGroup parent = (ViewGroup) player.getParent();
            if (parent != null) parent.removeView(player);
            player.destroy();
            player = null;
        }
        super.onDestroy();
    }
}

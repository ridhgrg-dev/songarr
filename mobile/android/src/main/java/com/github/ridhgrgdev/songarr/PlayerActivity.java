package com.github.ridhgrgdev.songarr;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.ViewGroup;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.Toast;
import android.widget.Toolbar;
import java.net.URI;
import java.util.Locale;

public final class PlayerActivity extends Activity {
    private WebView player;
    private String server = "";

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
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
                    url.getPort() > 65535) {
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

    private void openPlayer() {
        if (player != null) {
            ((ViewGroup) player.getParent()).removeView(player);
            player.destroy();
        }

        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setBackgroundColor(Color.rgb(5, 8, 16));
        layout.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });

        Toolbar tools = new Toolbar(this);
        tools.getMenu().add("Change server").setOnMenuItemClickListener(item -> {
            showConnect();
            return true;
        });
        LinearLayout.LayoutParams toolbarSize = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        toolbarSize.gravity = Gravity.END;
        layout.addView(tools, toolbarSize);

        player = new WebView(this);
        player.setBackgroundColor(Color.TRANSPARENT);
        player.getSettings().setJavaScriptEnabled(true);
        player.getSettings().setDomStorageEnabled(true);
        player.getSettings().setAllowFileAccess(false);
        player.getSettings().setAllowContentAccess(false);
        player.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        player.setWebChromeClient(new WebChromeClient());
        player.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                Uri url = request.getUrl();
                if (!sameServer(url)) return true;
                if ("/auth/link".equals(url.getPath()) || "/setup".equals(url.getPath())) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE));
                    } catch (ActivityNotFoundException ex) {
                        Toast.makeText(PlayerActivity.this, "Install a browser to sign in.", Toast.LENGTH_LONG).show();
                    }
                    return true;
                }
                return false;
            }
        });
        layout.addView(player, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));
        setContentView(layout);
        if (!server.isEmpty()) player.loadUrl(server + "/listen?client=embedded");
    }

    private void showConnect() {
        EditText address = new EditText(this);
        address.setSingleLine();
        address.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        address.setHint("https://music.example.com");
        address.setText(server);
        FrameLayout input = new FrameLayout(this);
        int margin = (int) (24 * getResources().getDisplayMetrics().density);
        input.setPadding(margin, 0, margin, 0);
        input.addView(address);
        AlertDialog dialog = new AlertDialog.Builder(this)
                .setTitle("Connect to SongArr")
                .setMessage("Enter your SongArr server’s HTTPS address.")
                .setView(input)
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Connect", null)
                .create();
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
        dialog.show();
    }

    @Override
    public void onBackPressed() {
        if (player.canGoBack()) player.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (player != null) {
            ((ViewGroup) player.getParent()).removeView(player);
            player.destroy();
        }
        super.onDestroy();
    }
}

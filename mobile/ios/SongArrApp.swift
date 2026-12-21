import AVFoundation
import SwiftUI
import UIKit
import WebKit

@main
struct SongArrApp: App {
    init() {
        let audioSession = AVAudioSession.sharedInstance()
        do {
            try audioSession.setCategory(.playback, mode: .default)
            try audioSession.setActive(true)
        } catch {
            // Audio session setup failed; continue launching.
        }
    }

    var body: some Scene {
        WindowGroup { PlayerScreen() }
    }
}

struct PlayerScreen: View {
    @AppStorage("server") private var server = ""
    @State private var address = ""
    @State private var connecting = false
    @State private var validationError = ""
    @State private var loadError = false
    @State private var revision = 0

    var body: some View {
        ZStack(alignment: .topTrailing) {
            if let origin = Self.origin(server) {
                if loadError {
                    ContentUnavailableView {
                        Label("Could not open SongArr", systemImage: "wifi.exclamationmark")
                    } description: {
                        Text("Check your network connection and the server address.")
                    } actions: {
                        Button("Try again", action: reloadPlayer)
                        Button("Change server", action: changeServer)
                    }
                } else {
                    PlayerWebView(origin: origin) { loadError = true }
                        .id(revision)
                        .ignoresSafeArea()
                }
                Menu {
                    Button("Reload SongArr", systemImage: "arrow.clockwise", action: reloadPlayer)
                    Button("Change Server…", systemImage: "server.rack", action: changeServer)
                } label: {
                    Image(systemName: "ellipsis")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(.white.opacity(0.45))
                        .frame(width: 28, height: 28)
                        .background(.ultraThinMaterial.opacity(0.4), in: Circle())
                }
                .accessibilityLabel("Server options")
                .padding(.top, 6)
                .padding(.trailing, 54)
            } else {
                connectionForm
            }
        }
        .background(Color(red: 0.051, green: 0.051, blue: 0.067))
        .tint(Color(red: 0.898, green: 0.627, blue: 0.051))
        .preferredColorScheme(.dark)
        .sheet(isPresented: $connecting) { connectionForm }
    }

    private var connectionForm: some View {
        VStack(alignment: .leading, spacing: 18) {
            Image(systemName: "headphones")
                .font(.largeTitle)
                .foregroundStyle(.tint)
                .accessibilityHidden(true)
            Text("Connect to SongArr").font(.title.bold())
            Text("Enter your SongArr server’s HTTPS address.").foregroundStyle(.secondary)
            TextField("https://music.example.com", text: $address)
                .textContentType(.URL)
                .keyboardType(.URL)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .textFieldStyle(.roundedBorder)
                .submitLabel(.go)
                .onSubmit(connect)
            if !validationError.isEmpty {
                Text(validationError).foregroundStyle(.red)
            }
            HStack(spacing: 12) {
                Button("Connect", action: connect)
                    .buttonStyle(.borderedProminent)
                if connecting {
                    Button("Cancel") {
                        connecting = false
                        validationError = ""
                    }
                    .buttonStyle(.bordered)
                }
            }
        }
        .padding(24)
        .frame(maxWidth: 460, maxHeight: .infinity)
    }

    private func changeServer() {
        address = server
        validationError = ""
        connecting = true
    }

    private func reloadPlayer() {
        loadError = false
        revision += 1
    }

    private func connect() {
        guard let origin = Self.origin(address) else {
            validationError = "Enter a valid HTTPS server address."
            return
        }
        server = origin.absoluteString
        connecting = false
        validationError = ""
        reloadPlayer()
    }

    static func origin(_ input: String) -> URL? {
        guard var parts = URLComponents(string: input.trimmingCharacters(in: .whitespacesAndNewlines)),
              parts.scheme?.lowercased() == "https",
              let host = parts.host?.lowercased(), !host.isEmpty,
              parts.user == nil, parts.password == nil,
              parts.query == nil, parts.fragment == nil,
              parts.percentEncodedPath.isEmpty || parts.percentEncodedPath == "/",
              (1...65535).contains(parts.port ?? 443) else { return nil }
        parts.scheme = "https"
        parts.host = host
        parts.path = ""
        if parts.port == 443 { parts.port = nil }
        return parts.url
    }
}

struct PlayerWebView: UIViewRepresentable {
    let origin: URL
    let onFailure: () -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(origin: origin, onFailure: onFailure)
    }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        webView.isOpaque = false
        webView.backgroundColor = UIColor(red: 0.051, green: 0.051, blue: 0.067, alpha: 1.0)
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        if let entry = URL(string: "/", relativeTo: origin) {
            webView.load(URLRequest(url: entry))
        }
        return webView
    }

    func updateUIView(_ view: WKWebView, context: Context) {}

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let origin: URL
        let onFailure: () -> Void

        init(origin: URL, onFailure: @escaping () -> Void) {
            self.origin = origin
            self.onFailure = onFailure
        }

        private func isSameOrigin(_ url: URL) -> Bool {
            url.scheme?.lowercased() == "https" &&
                url.host?.lowercased() == origin.host &&
                (url.port ?? 443) == (origin.port ?? 443) &&
                url.user == nil &&
                url.password == nil
        }

        private func shouldIgnoreNavigationError(_ error: Error) -> Bool {
            let nsError = error as NSError
            return nsError.code == NSURLErrorCancelled ||
                (nsError.domain == "WebKitErrorDomain" && nsError.code == 102)
        }

        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = navigationAction.request.url else {
                decisionHandler(.cancel)
                return
            }
            if navigationAction.targetFrame?.isMainFrame == false {
                let scheme = url.scheme?.lowercased()
                if scheme == "https" || url.absoluteString == "about:blank" {
                    decisionHandler(.allow)
                } else {
                    decisionHandler(.cancel)
                }
                return
            }
            guard isSameOrigin(url) else {
                decisionHandler(.cancel)
                if let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" {
                    UIApplication.shared.open(url, options: [:], completionHandler: nil)
                }
                return
            }
            if url.path == "/auth/link" || url.path == "/setup" {
                decisionHandler(.cancel)
                UIApplication.shared.open(url, options: [:], completionHandler: nil)
                return
            }
            decisionHandler(.allow)
        }

        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                     for navigationAction: WKNavigationAction,
                     windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let url = navigationAction.request.url {
                if isSameOrigin(url) {
                    if url.path == "/auth/link" || url.path == "/setup" {
                        UIApplication.shared.open(url, options: [:], completionHandler: nil)
                    } else {
                        webView.load(navigationAction.request)
                    }
                } else if let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" {
                    UIApplication.shared.open(url, options: [:], completionHandler: nil)
                }
            }
            return nil
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                     withError error: Error) {
            if !shouldIgnoreNavigationError(error) { onFailure() }
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            if !shouldIgnoreNavigationError(error) { onFailure() }
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            webView.reload()
        }
    }
}

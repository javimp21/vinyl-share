import Combine
import UIKit
import WebKit

/// What the page says is going on. Mirrors RemoteState in src/lib/nativeRemote.ts.
struct RemoteState {
    let title: String
    let artist: String
    let playing: Bool
    let message: String
    let action: String
    let sleeve: Bool
    let keepTitle: Bool

    init?(_ body: Any) {
        guard let body = body as? [String: Any] else { return nil }
        title = body["title"] as? String ?? ""
        artist = body["artist"] as? String ?? ""
        playing = body["playing"] as? Bool ?? false
        message = body["message"] as? String ?? ""
        action = body["action"] as? String ?? ""
        sleeve = body["sleeve"] as? Bool ?? false
        keepTitle = body["keepTitle"] as? Bool ?? false
    }
}

enum RemoteButton: String {
    case toggle, next, previous, sleeve, title, action
}

/// The turntable: a single web page that moves between the phone and the TV, so the music and the
/// login survive when the TV comes and goes.
@MainActor
final class Deck: NSObject, ObservableObject {
    static let shared = Deck()
    private static let page = URL(string: "https://vinyl-share-theta.vercel.app/?tv")!

    /// nil: the page is not in TV mode (login, editor or still loading)
    @Published private(set) var state: RemoteState?
    @Published private(set) var isOnTv = false
    @Published private(set) var failed = false

    weak var phone: UIView? { didSet { place() } }
    weak var tv: UIView? { didSet { place() } }

    private let webView: WKWebView

    private override init() {
        let configuration = WKWebViewConfiguration()
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []
        webView = WKWebView(frame: .zero, configuration: configuration)
        super.init()
        webView.configuration.userContentController.add(self, name: "vinylShare")
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.isOpaque = false
        webView.backgroundColor = .black
        #if DEBUG
        webView.isInspectable = true
        #endif
        load()
    }

    func load() {
        failed = false
        webView.load(URLRequest(url: Self.page))
    }

    func press(_ button: RemoteButton) {
        webView.evaluateJavaScript("window.vinylShareRemote?.('\(button.rawValue)')", completionHandler: nil)
    }

    /// Only TV mode goes to the TV. The login needs the keyboard, and nobody should read it there.
    private func place() {
        let screen = state == nil ? nil : tv
        guard let home = screen ?? phone else { return }
        isOnTv = screen != nil
        UIApplication.shared.isIdleTimerDisabled = isOnTv
        if webView.superview !== home {
            webView.frame = home.bounds
            home.addSubview(webView)
        }
        webView.evaluateJavaScript(
            "document.documentElement.dataset.screen = '\(isOnTv ? "tv" : "phone")'", completionHandler: nil)
    }
}

extension Deck: WKScriptMessageHandler {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == Self.page.host() else { return }
        state = RemoteState(message.body)
        place()
    }
}

extension Deck: WKNavigationDelegate, WKUIDelegate {
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        state = nil
        place()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        // Cancelled: another page started loading before this one arrived
        failed = (error as NSError).code != NSURLErrorCancelled
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        state = nil
        place()
        load()
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url, url.scheme == "https" { UIApplication.shared.open(url) }
        return nil
    }
}

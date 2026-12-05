import SwiftUI
import WebKit

struct WebViewContainer: UIViewRepresentable {
  let url: URL
  @Binding var loadError: String?
  @Binding var reloadTrigger: Int

  func makeCoordinator() -> Coordinator {
    Coordinator(parent: self)
  }

  func makeUIView(context: Context) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .default()
    config.allowsInlineMediaPlayback = true
    config.defaultWebpagePreferences.allowsContentJavaScript = true

    let contentController = WKUserContentController()
    contentController.add(context.coordinator.bridge, name: "liveActivity")
    config.userContentController = contentController

    let webView = WKWebView(frame: .zero, configuration: config)
    webView.navigationDelegate = context.coordinator
    webView.uiDelegate = context.coordinator
    webView.allowsBackForwardNavigationGestures = false
    webView.scrollView.bounces = false
    webView.scrollView.showsVerticalScrollIndicator = false
    webView.scrollView.showsHorizontalScrollIndicator = false
    webView.scrollView.contentInsetAdjustmentBehavior = .automatic
    webView.isOpaque = false
    webView.backgroundColor = UIColor(red: 15/255, green: 15/255, blue: 16/255, alpha: 1)
    webView.scrollView.backgroundColor = UIColor(red: 15/255, green: 15/255, blue: 16/255, alpha: 1)

    context.coordinator.lastReloadTrigger = reloadTrigger
    webView.load(URLRequest(url: url))
    return webView
  }

  func updateUIView(_ webView: WKWebView, context: Context) {
    if context.coordinator.lastReloadTrigger != reloadTrigger {
      context.coordinator.lastReloadTrigger = reloadTrigger
      webView.load(URLRequest(url: url))
    }
  }

  final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
    let parent: WebViewContainer
    let bridge = LiveActivityBridge()
    var lastReloadTrigger: Int = 0

    init(parent: WebViewContainer) {
      self.parent = parent
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
      DispatchQueue.main.async {
        self.parent.loadError = nil
      }
    }

    func webView(
      _ webView: WKWebView,
      didFailProvisionalNavigation navigation: WKNavigation!,
      withError error: Error
    ) {
      let nsErr = error as NSError
      if nsErr.code == NSURLErrorCancelled { return }
      DispatchQueue.main.async {
        self.parent.loadError = error.localizedDescription
      }
    }

    func webView(
      _ webView: WKWebView,
      createWebViewWith configuration: WKWebViewConfiguration,
      for navigationAction: WKNavigationAction,
      windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
      if navigationAction.targetFrame == nil, let targetUrl = navigationAction.request.url {
        UIApplication.shared.open(targetUrl)
      }
      return nil
    }
  }
}

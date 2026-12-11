import UIKit
import WebKit

final class Probe: UIResponder, UIApplicationDelegate, WKNavigationDelegate {
    var window: UIWindow?
    var view: WKWebView!
    var started = false
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey : Any]? = nil) -> Bool {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        view = WKWebView(frame: UIScreen.main.bounds, configuration: config)
        view.navigationDelegate = self
        let controller = UIViewController()
        controller.view = view
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = controller
        window.makeKeyAndVisible()
        self.window = window
        view.load(URLRequest(url: URL(string: "https://cyuaa.github.io/framecut-web/")!))
        return true
    }
    func report(_ message: String) {
        let dir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        try? (message + "\n").write(to: dir.appendingPathComponent("verdict.txt"), atomically: true, encoding: .utf8)
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard !started else { return }; started = true
        let script = try! String(contentsOf: Bundle.main.url(forResource: "scenario", withExtension: "js")!, encoding: .utf8)
        Task { @MainActor in
            do {
                let value = try await webView.callAsyncJavaScript(script, arguments: [:], in: nil, contentWorld: .page)
                self.report(String(describing: value ?? "FAIL missing verdict"))
            } catch { self.report("FAIL \(error)") }
        }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { report("FAIL loading public URL: \(error)") }
}
UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(Probe.self))

// Runs the self-test in Safari's engine, out of sight: swift scripts/safari.swift http://localhost:4196/ file.pdf [file.pdf ...]
// Serve a build made with VITE_SELFTEST=1 there first. Saved files go to fixtures/out/safari.
import Cocoa
import WebKit

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let window = NSWindow(contentRect: NSRect(x: -9000, y: -9000, width: 1280, height: 900), styleMask: [.borderless], backing: .buffered, defer: false)
let fresh = WKWebViewConfiguration()
// A place of its own for each run. A private one could not keep files.
let place = UUID()
fresh.websiteDataStore = WKWebsiteDataStore(forIdentifier: place)
fresh.userContentController.addUserScript(WKUserScript(source: "window.wrong = []; addEventListener('error', (e) => wrong.push(e.message)); addEventListener('unhandledrejection', (e) => wrong.push(String(e.reason?.stack ?? e.reason)));", injectionTime: .atDocumentStart, forMainFrameOnly: true))
let view = WKWebView(frame: window.contentLayoutRect, configuration: fresh)
// Pages in a window that nobody sees are not drawn otherwise.
let seen = NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")
if view.responds(to: seen) {
    typealias Set = @convention(c) (NSObject, Selector, Bool) -> Void
    unsafeBitCast(view.method(for: seen), to: Set.self)(view, seen, false)
}
window.contentView = view
window.orderBack(nil)

let out = URL(fileURLWithPath: "fixtures/out/safari")
try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
let files = CommandLine.arguments.dropFirst(2).map { path -> [String: String] in
    ["name": (path as NSString).lastPathComponent, "data": (try! Data(contentsOf: URL(fileURLWithPath: path))).base64EncodedString()]
}
final class Loaded: NSObject, WKNavigationDelegate {
    func webView(_ view: WKWebView, didFinish _: WKNavigation!) {
        Task { @MainActor in
            do {
                let script = """
                for (let i = 0; !window.selftest && i < 200; i++) await new Promise((r) => setTimeout(r, 50));
                const wrote = {};
                const inputs = files.map(({ name, data }) => ({ name, read: async () => new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]) }));
                const write = async (name, file) => { let s = ''; for (const b of new Uint8Array(await file.arrayBuffer())) s += String.fromCharCode(b); wrote[name] = btoa(s); };
                const lines = await window.selftest({ inputs, write, probe: 'http://127.0.0.1:9/' });
                for (const one of window.wrong) lines.push({ check: 'no error on the page', ok: false, note: one });
                return JSON.stringify({ lines, wrote });
                """
                let said = try await view.callAsyncJavaScript(script, arguments: ["files": files], contentWorld: .page) as! String
                let all = try JSONSerialization.jsonObject(with: Data(said.utf8)) as! [String: Any]
                for (name, data) in all["wrote"] as! [String: String] { try Data(base64Encoded: data)!.write(to: out.appendingPathComponent(name)) }
                let lines = all["lines"] as! [[String: Any]]
                for line in lines { print((line["ok"] as! Bool) ? "ok  " : "FAIL", line["check"]!, "|", line["note"]!) }
                exit(lines.allSatisfy { $0["ok"] as! Bool } ? 0 : 1)
            } catch { print("FAIL", error); exit(1) }
        }
    }
}
let loaded = Loaded()
view.navigationDelegate = loaded
view.load(URLRequest(url: URL(string: CommandLine.arguments[1])!))
DispatchQueue.main.asyncAfter(deadline: .now() + 60) { print("FAIL took longer than a minute"); exit(1) }
app.run()

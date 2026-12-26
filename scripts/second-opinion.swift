// Reads finished files with Apple's PDFKit, so our own engine is not the only judge.
// swift scripts/second-opinion.swift SECRET file.pdf [SECRET file.pdf ...]
import Foundation
import PDFKit

var failed = false
let args = Array(CommandLine.arguments.dropFirst())
for i in stride(from: 0, to: args.count - 1, by: 2) {
    let (secret, path) = (args[i], args[i + 1])
    let name = URL(fileURLWithPath: path).lastPathComponent
    guard let pdf = PDFDocument(url: URL(fileURLWithPath: path)), pdf.pageCount > 0 else {
        print("FAIL \(name): PDFKit cannot open it"); failed = true; continue
    }
    var bad: [String] = []
    for p in 0..<pdf.pageCount {
        guard let page = pdf.page(at: p) else { bad.append("page \(p + 1) missing"); continue }
        if (page.string ?? "").contains(secret) { bad.append("text on page \(p + 1)") }
        for note in page.annotations where (note.contents ?? "").contains(secret) || (note.widgetStringValue ?? "").contains(secret) { bad.append("note on page \(p + 1)") }
        if page.thumbnail(of: NSSize(width: 100, height: 100), for: .mediaBox).size.width == 0 { bad.append("page \(p + 1) does not draw") }
    }
    if let info = pdf.documentAttributes, "\(info)".contains(secret) { bad.append("document info") }
    if pdf.outlineRoot != nil { bad.append("bookmarks") }
    if !(pdf.page(at: 1)?.string ?? "").contains("KEEP") { bad.append("kept page lost its text") }
    print(bad.isEmpty ? "ok   \(name)" : "FAIL \(name): \(bad.joined(separator: ", "))")
    if !bad.isEmpty { failed = true }
}
exit(failed ? 1 : 0)

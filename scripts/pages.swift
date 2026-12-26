// What Apple's PDFKit sees in each page: swift scripts/pages.swift file.pdf [file.pdf ...]
import Foundation
import PDFKit

var out: [[[String: Any]]] = []
for path in CommandLine.arguments.dropFirst() {
    let pdf = PDFDocument(url: URL(fileURLWithPath: path))
    out.append((0..<(pdf?.pageCount ?? 0)).map { n in
        let page = pdf!.page(at: n)!
        let words = (page.string ?? "").split(whereSeparator: \.isNewline).first.map(String.init) ?? ""
        return ["text": words, "turn": page.rotation, "info": pdf!.documentAttributes?.count ?? 0]
    })
}
print(String(data: try! JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)

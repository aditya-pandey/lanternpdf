// Takes the letters of the name out of the app's own font, at the weight of its headline, and writes them to letters.json:
// woff2_decompress a copy of ../src/ui/bricolage.woff2, then: swift source/letters.swift <the .ttf> > source/letters.json
import CoreText
import Foundation

let font = CTFontManagerCreateFontDescriptorsFromURL(URL(fileURLWithPath: CommandLine.arguments[1]) as CFURL) as! [CTFontDescriptor]
let heavy = CTFontDescriptorCreateCopyWithAttributes(font[0], [kCTFontVariationAttribute: [0x77676874: 700]] as CFDictionary)  // 'wght'
let face = CTFontCreateWithFontDescriptor(heavy, 1000, nil)
let scale = 148 / CTFontGetCapHeight(face)          // capitals 148 high, as shapes.py wants them
let tight = -0.012 * 1000.0
var out: [[String]] = []
var left: CGFloat? = nil
var right: CGFloat = 0
let line = CTLineCreateWithAttributedString(NSAttributedString(string: "Lantern PDF", attributes: [
  NSAttributedString.Key(kCTFontAttributeName as String): face, NSAttributedString.Key(kCTKernAttributeName as String): tight]))
var words = ["", ""]
for run in CTLineGetGlyphRuns(line) as! [CTRun] {
  for i in 0..<CTRunGetGlyphCount(run) {
    var glyph = CGGlyph(), at = CGPoint.zero, index = CFIndex()
    let one = CFRange(location: i, length: 1)
    CTRunGetGlyphs(run, one, &glyph); CTRunGetPositions(run, one, &at); CTRunGetStringIndices(run, one, &index)
    guard let path = CTFontCreatePathForGlyph(face, glyph, nil) else { continue }
    if left == nil { left = at.x + path.boundingBox.minX }
    right = max(right, at.x + path.boundingBox.maxX)
    let p = { (q: CGPoint) in String(format: "%.2f %.2f", (q.x + at.x - left!) * scale, -q.y * scale) }
    var d = "", now = CGPoint.zero
    path.applyWithBlock { e in
      let q = e.pointee.points
      switch e.pointee.type {
      case .moveToPoint: d += "M" + p(q[0]) + " "; now = q[0]
      case .addLineToPoint: d += "L" + p(q[0]) + " "; now = q[0]
      case .addQuadCurveToPoint:
        let a = CGPoint(x: now.x + (q[0].x - now.x) * 2 / 3, y: now.y + (q[0].y - now.y) * 2 / 3)
        let b = CGPoint(x: q[1].x + (q[0].x - q[1].x) * 2 / 3, y: q[1].y + (q[0].y - q[1].y) * 2 / 3)
        d += "C" + p(a) + " " + p(b) + " " + p(q[1]) + " "; now = q[1]
      case .addCurveToPoint: d += "C" + p(q[0]) + " " + p(q[1]) + " " + p(q[2]) + " "; now = q[2]
      case .closeSubpath: d += "Z "
      @unknown default: break
      }
    }
    words[index >= 7 ? 1 : 0] += d
  }
}
let made: [String: Any] = ["words": words.map { $0.trimmingCharacters(in: .whitespaces) }, "width": Double(String(format: "%.2f", (right - left!) * scale))!]
print(String(data: try! JSONSerialization.data(withJSONObject: made, options: [.sortedKeys]), encoding: .utf8)!)

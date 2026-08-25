import Foundation
import PDFKit
import AppKit
import CoreGraphics

// Renders one image per PDF page, at the page's NATIVE resolution.
//
// Native, not higher: every page of these scans holds an image of roughly
// 800x1200 pixels whatever its declared page box says, so rendering larger
// invents nothing and costs disk. The scale is derived per page from the
// embedded image's width against the media box, because the box varies from
// 156x241 to 612x1008 points across one document while the pixels do not.
//
// One image per PDF page, not per leaf. A logbook page is often a spread — free
// notes above the binding, the ruled table below — and the two halves are one
// unit: the notes comment on the period the table covers. They are separated by
// a `region` on the `pages` row, never by cropping files apart on disk.

/// Largest embedded image on a page, in pixels. Used only to recover the scan's
/// true resolution; the pixels themselves come from rendering the page.
func embeddedSize(_ page: CGPDFPage) -> (w: Int, h: Int) {
    var best = (w: 0, h: 0)
    guard let dict = page.dictionary else { return best }
    var res: CGPDFDictionaryRef?
    guard CGPDFDictionaryGetDictionary(dict, "Resources", &res), let r = res else { return best }
    var xo: CGPDFDictionaryRef?
    guard CGPDFDictionaryGetDictionary(r, "XObject", &xo), let x = xo else { return best }
    CGPDFDictionaryApplyBlock(x, { _, obj, _ in
        var strm: CGPDFStreamRef?
        if CGPDFObjectGetValue(obj, .stream, &strm), let s = strm,
           let sd = CGPDFStreamGetDictionary(s) {
            var w: CGPDFInteger = 0, h: CGPDFInteger = 0
            if CGPDFDictionaryGetInteger(sd, "Width", &w),
               CGPDFDictionaryGetInteger(sd, "Height", &h), Int(w) > best.w {
                best = (Int(w), Int(h))
            }
        }
        return true
    }, nil)
    return best
}

let args = CommandLine.arguments
guard args.count == 4 else {
    FileHandle.standardError.write("usage: pdfpages <in.pdf> <outDir> <slug>\n".data(using: .utf8)!)
    exit(2)
}
let url = URL(fileURLWithPath: args[1])
guard let doc = PDFDocument(url: url), let cg = CGPDFDocument(url as CFURL) else {
    FileHandle.standardError.write("cannot open \(args[1])\n".data(using: .utf8)!)
    exit(1)
}
let outDir = URL(fileURLWithPath: args[2])
try FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)

var manifest: [[String: Any]] = []
for i in 0..<doc.pageCount {
    autoreleasepool {
        guard let page = doc.page(at: i), let cgPage = cg.page(at: i + 1) else { return }
        let box = page.bounds(for: .mediaBox)
        let native = embeddedSize(cgPage)
        // Fall back to 150 dpi when a page embeds no image (a vector or blank page).
        let scale = native.w > 0 ? CGFloat(native.w) / box.width : 150.0 / 72.0
        let size = NSSize(width: (box.width * scale).rounded(), height: (box.height * scale).rounded())

        // A CGContext of an explicit pixel size, NOT NSImage.lockFocus(): lockFocus
        // renders at the screen's backing scale, so on a Retina display it
        // silently produced images at twice the requested size — double the
        // bytes, no extra detail, and a manifest that disagreed with the files.
        let px = (w: Int(size.width), h: Int(size.height))
        guard let ctx = CGContext(
            data: nil, width: px.w, height: px.h,
            bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceRGB(),
            bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
        ) else { return }
        ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
        ctx.fill(CGRect(x: 0, y: 0, width: px.w, height: px.h))
        ctx.scaleBy(x: scale, y: scale)
        ctx.translateBy(x: -box.origin.x, y: -box.origin.y)
        page.draw(with: .mediaBox, to: ctx)

        guard let cgImage = ctx.makeImage() else { return }
        let rep = NSBitmapImageRep(cgImage: cgImage)
        guard let jpg = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.82]) else { return }
        let name = String(format: "p%03d.jpg", i + 1)
        try? jpg.write(to: outDir.appendingPathComponent(name))
        manifest.append([
            "page": i + 1,
            "file": "\(args[3])/\(name)",
            "width": px.w, "height": px.h,
            "rotation": page.rotation,
            "boxWidthPt": Int(box.width), "boxHeightPt": Int(box.height),
        ])
    }
}
let json = try JSONSerialization.data(withJSONObject: [
    "document": args[3],
    "source": url.lastPathComponent,
    "pages": manifest,
], options: [.prettyPrinted, .sortedKeys])
try json.write(to: outDir.appendingPathComponent("pages.json"))
print("\(args[3]): \(manifest.count) pages -> \(outDir.path)")

// mcp/tools/contentpass.swift
// Decode once, emit everything. Reads one JSON request per line, writes one per line.
import Foundation
import CoreImage
import Vision
import NaturalLanguage

struct Request: Decodable { let path: String; let thumb: String }

let ciContext = CIContext(options: [.useSoftwareRenderer: false])

/// Renders to a fixed-size RGBA buffer. `width` * `height` * 4 bytes, row-major.
func render(_ image: CIImage, width: Int, height: Int) -> [UInt8]? {
    // A malformed decode can hand back a non-nil CIImage with a zero or
    // infinite extent; dividing by that below produces NaN in the transform,
    // which aborts this long-lived process instead of just failing one photo.
    guard image.extent.width.isFinite, image.extent.width > 0,
          image.extent.height.isFinite, image.extent.height > 0 else { return nil }
    var bytes = [UInt8](repeating: 0, count: width * height * 4)
    guard let space = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
    let scaled = image.transformed(by: CGAffineTransform(
        scaleX: CGFloat(width) / image.extent.width,
        y: CGFloat(height) / image.extent.height))
    bytes.withUnsafeMutableBytes { raw in
        ciContext.render(scaled,
                         toBitmap: raw.baseAddress!,
                         rowBytes: width * 4,
                         bounds: CGRect(x: 0, y: 0, width: width, height: height),
                         format: .RGBA8,
                         colorSpace: space)
    }
    return bytes
}

/// 64-bit difference hash: 9x8 greyscale, one bit per horizontal neighbour comparison.
func dhash(_ image: CIImage) -> UInt64 {
    guard let px = render(image, width: 9, height: 8) else { return 0 }
    var hash: UInt64 = 0
    var bit = 0
    for y in 0..<8 {
        for x in 0..<8 {
            let l = { (i: Int) -> Int in
                let o = (y * 9 + i) * 4
                return Int(px[o]) * 299 + Int(px[o + 1]) * 587 + Int(px[o + 2]) * 114
            }
            if l(x) > l(x + 1) { hash |= (1 << UInt64(bit)) }
            bit += 1
        }
    }
    return hash
}

/// Mean colour of the 32x32 render — cheap and stable, but a mean, not a palette.
/// Measured over the whole library, 60.6% of photos land within 25 of neutral and
/// name out as grey/white/black. It answers "the yellow ones" for photos genuinely
/// dominated by one hue and says nothing useful about the rest.
func dominant(_ image: CIImage) -> (Int, Int, Int) {
    guard let px = render(image, width: 32, height: 32) else { return (0, 0, 0) }
    var r = 0, g = 0, b = 0
    for i in stride(from: 0, to: px.count, by: 4) {
        r += Int(px[i]); g += Int(px[i + 1]); b += Int(px[i + 2])
    }
    let n = px.count / 4
    return (r / n, g / n, b / n)
}

/// NLLanguageRecognizer never surfaces "I don't know" through dominantLanguage
/// (or languageHypotheses) — with any linguistic signal at all it guesses,
/// confidently or not: "a" comes back Hungarian at 18.6%, "OK" Polish at 29%.
/// A label nobody can stand behind is the same defect as the hardcoded
/// "fr-FR" this replaced, just wearing a different costume. Below this floor
/// we report nil ourselves instead of repeating the recognizer's guess.
let languageConfidenceFloor = 0.5

/// Detects the language of recognised text rather than assuming the first of
/// Vision's candidate languages — `recognitionLanguages` holds both fr-FR and
/// en-US, so labelling everything "fr-FR" would be wrong for English text.
/// Returns nil for empty input, when the recognizer has no signal, and when
/// its best guess falls below `languageConfidenceFloor`: a null is honest, a
/// low-confidence label is not.
func detectLanguage(_ text: String) -> String? {
    guard !text.isEmpty else { return nil }
    let recognizer = NLLanguageRecognizer()
    recognizer.processString(text)
    guard let (language, confidence) = recognizer.languageHypotheses(withMaximum: 1).first,
          confidence >= languageConfidenceFloor else { return nil }
    return language.rawValue
}

func ocr(_ image: CIImage) -> (String, String?, Int) {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["fr-FR", "en-US"]
    request.usesLanguageCorrection = true
    let handler = VNImageRequestHandler(ciImage: image, options: [:])
    guard (try? handler.perform([request])) != nil,
          let results = request.results, !results.isEmpty else { return ("", nil, 0) }
    let lines = results.compactMap { $0.topCandidates(1).first?.string }
    let text = lines.joined(separator: "\n")
    return (text, detectLanguage(text), lines.count)
}

func writeThumb(_ image: CIImage, to path: String) -> Bool {
    // Same zero/infinite-extent risk as render()'s divide — guard identically
    // rather than leaving one of the two call sites unprotected.
    guard image.extent.width.isFinite, image.extent.width > 0,
          image.extent.height.isFinite, image.extent.height > 0 else { return false }
    let side: CGFloat = 224
    let scale = side / max(image.extent.width, image.extent.height)
    let scaled = image.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
    guard let space = CGColorSpace(name: CGColorSpace.sRGB) else { return false }
    let url = URL(fileURLWithPath: path)
    try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(),
                                             withIntermediateDirectories: true)
    return (try? ciContext.writeJPEGRepresentation(
        of: scaled, to: url, colorSpace: space,
        options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.92]
    )) != nil
}

func emit(_ object: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: object),
          let line = String(data: data, encoding: .utf8) else { return }
    print(line)
    fflush(stdout)
}

/// Handles exactly one request line and emits exactly one response line.
/// Pulled out of the loop body so it can be run inside `autoreleasepool` —
/// `continue` inside an `autoreleasepool` closure doesn't compile, since the
/// closure isn't the loop body, so early-outs here use `return` instead and
/// the pool just calls this once per line.
func handle(_ line: String) {
    guard let data = line.data(using: .utf8),
          let request = try? JSONDecoder().decode(Request.self, from: data) else {
        emit(["ok": false, "error": "bad request"]); return
    }
    // .applyOrientationProperty rotates pixels to match the EXIF orientation tag.
    // Without it, most of this library (iPhone HEIC/JPEG, rotation-tagged not rotated)
    // gets OCR'd and hashed sideways — Vision silently returns fewer/no lines rather
    // than erroring, and a photo's dHash would disagree with its own upright copy.
    guard let image = CIImage(contentsOf: URL(fileURLWithPath: request.path),
                               options: [.applyOrientationProperty: true]) else {
        emit(["ok": false, "error": "cannot decode \(request.path)"]); return
    }
    let (text, lang, blocks) = ocr(image)
    let (r, g, b) = dominant(image)
    // The thumbnail is a stage-B convenience; OCR, dHash and colour are what
    // stage A exists to produce and are already computed by this point. Failing
    // the whole response on a thumb write would throw them away and make the
    // caller retry the photo forever — so a full disk would read as "every photo
    // failed" rather than "the text is stored, the thumbnails are not".
    var response: [String: Any] = [
        "ok": true, "ocr": text, "lang": lang as Any, "blocks": blocks,
        "dhash": String(format: "%016llx", dhash(image)), "r": r, "g": g, "b": b,
    ]
    if !writeThumb(image, to: request.thumb) { response["thumbError"] = "cannot write thumb" }
    emit(response)
}

while let line = readLine(strippingNewline: true) {
    // Swift command-line tools have no run loop, so nothing ever drains the
    // top-level autorelease pool: every autoreleased Core Image / Vision
    // object from a request stays alive for the process's whole lifetime.
    // Invisible for a handful of photos, ~0.8 MB/photo across 41k — enough
    // to OOM-kill a 55-minute run partway through. One pool per request
    // releases everything that request allocated as soon as it's done.
    autoreleasepool {
        handle(line)
    }
}

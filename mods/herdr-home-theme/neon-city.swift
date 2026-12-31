// Draws neon-city.jpg, the city behind the Neon theme:
//   swift neon-city.swift out.png && sips -s format jpeg -s formatOptions 82 out.png --out neon-city.jpg
// The sidebar covers the left sixth: no signs low there, the agents are listed over it.
// Always the same picture: the random numbers start from a fixed seed.
import AppKit
import CoreImage

let W = 2880.0, H = 1800.0, street = 300.0
var seed: UInt64 = 2077
func rnd(_ a: Double = 0, _ b: Double = 1) -> Double {
  seed = seed &* 6364136223846793005 &+ 1442695040888963407
  return a + (b - a) * Double(seed >> 33) / Double(1 << 31)
}
func color(_ hex: Int, _ a: Double = 1) -> CGColor {
  CGColor(srgbRed: Double(hex >> 16 & 255) / 255, green: Double(hex >> 8 & 255) / 255, blue: Double(hex & 255) / 255, alpha: a)
}
let space = CGColorSpace(name: CGColorSpace.sRGB)!
func canvas() -> CGContext {
  CGContext(data: nil, width: Int(W), height: Int(H), bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
}
func gradient(_ c: CGContext, _ stops: [(Double, CGColor)], from: CGPoint, to: CGPoint) {
  let g = CGGradient(colorsSpace: space, colors: stops.map { $0.1 } as CFArray, locations: stops.map { CGFloat($0.0) })!
  c.drawLinearGradient(g, start: from, end: to, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
}
func glow(_ c: CGContext, _ x: Double, _ y: Double, _ r: Double, _ hex: Int, _ a: Double) {
  let g = CGGradient(colorsSpace: space, colors: [color(hex, a), color(hex, a * 0.35), color(hex, 0)] as CFArray, locations: [0, 0.4, 1])!
  c.drawRadialGradient(g, startCenter: CGPoint(x: x, y: y), startRadius: 0, endCenter: CGPoint(x: x, y: y), endRadius: r, options: [])
}
let neon = [0xff2e97, 0x19e3ff, 0xb14bff, 0xff2e97, 0x19e3ff, 0xffb03a]

let c = canvas()
gradient(c, [(0, color(0xd0287f)), (0.12, color(0x7a1a78)), (0.34, color(0x35105c)), (0.7, color(0x120a33)), (1, color(0x070518))],
         from: CGPoint(x: 0, y: street + 120), to: CGPoint(x: 0, y: H))
glow(c, W * 0.70, street + 330, 900, 0xff3d9a, 0.55)
glow(c, W * 0.18, street + 300, 760, 0x1fb6ff, 0.35)

// Buildings from far, pale with haze, to near, almost black.
struct Layer { let body, haze: Int; let low, high, thin, wide, light: Double }
let layers = [
  Layer(body: 0x5a1f78, haze: 0xb02a86, low: 360, high: 900, thin: 60, wide: 150, light: 0.10),
  Layer(body: 0x3a1762, haze: 0x7c2280, low: 300, high: 1020, thin: 80, wide: 190, light: 0.22),
  Layer(body: 0x211048, haze: 0x4a1a68, low: 240, high: 900, thin: 110, wide: 240, light: 0.34),
  Layer(body: 0x110a2c, haze: 0x260f48, low: 160, high: 760, thin: 150, wide: 300, light: 0.42),
]
for (n, l) in layers.enumerated() {
  var x = -rnd(0, 100)
  while x < W {
    let w = rnd(l.thin, l.wide), mid = abs((x + w / 2) / W - 0.45) * 2  // lower in the middle
    let h = l.low + (l.high - l.low) * pow(rnd(), 1.4) * (0.45 + 0.55 * min(1, mid * 1.3)), base = street - 20
    c.saveGState()
    c.clip(to: CGRect(x: x, y: base, width: w, height: h))
    gradient(c, [(0, color(l.haze)), (0.45, color(l.body)), (1, color(l.body))], from: CGPoint(x: 0, y: base), to: CGPoint(x: 0, y: base + h))
    c.restoreGState()
    let top = base + h
    if rnd() < 0.5 { c.setFillColor(color(l.body)); c.fill(CGRect(x: x + w * 0.2, y: top - 1, width: w * rnd(0.3, 0.6), height: rnd(15, 60))) }
    if rnd() < 0.45 {
      let ax = x + w * rnd(0.3, 0.7), ah = rnd(50, 150)
      c.setFillColor(color(l.body)); c.fill(CGRect(x: ax, y: top, width: 3, height: ah))
      glow(c, ax + 1.5, top + ah, 16, 0xff4060, 0.9)
    }
    // Windows
    let step = 9.0 + Double(n) * 3.5, size = 3.0 + Double(n) * 1.3, tint = [0xffc27a, 0x7fe9ff, 0xff8fd0, 0xffe3b0][Int(rnd(0, 3.99))]
    var wy = base + 14
    while wy < top - 12 {
      let dark = rnd() < 0.35
      var wx = x + 9
      while wx < x + w - 9 {
        if !dark && rnd() < l.light { c.setFillColor(color(tint, rnd(0.25, 0.95))); c.fill(CGRect(x: wx, y: wy, width: size * 1.3, height: size)) }
        wx += step
      }
      wy += step * 1.25
    }
    // A lit edge
    if n > 0 && rnd() < 0.3 {
      let hex = neon[Int(rnd(0, 5.99))]
      c.saveGState(); c.setShadow(offset: .zero, blur: 26, color: color(hex)); c.setFillColor(color(hex, 0.95))
      c.fill(CGRect(x: rnd() < 0.5 ? x : x + w - 3, y: base + h * 0.3, width: 3.5, height: h * 0.7)); c.restoreGState()
    }
    x += w + rnd(-14, n == 3 ? 60 : 18)
  }
  // Haze between the layers
  if n < 3 {
    c.saveGState(); c.setBlendMode(.screen)
    gradient(c, [(0, color(n == 0 ? 0xc2307f : 0x5b2a9a, 0.5)), (1, color(0x000000, 0))], from: CGPoint(x: 0, y: street), to: CGPoint(x: 0, y: street + 460))
    c.restoreGState()
  }
}

// Signs
func sign(_ text: String, _ x: Double, _ y: Double, _ size: Double, _ hex: Int, upright: Bool) {
  let font = NSFont(name: "AppleSDGothicNeo-Bold", size: size) ?? NSFont.boldSystemFont(ofSize: size)
  let letters = upright ? text.map { String($0) } : [text]
  let w = letters.map { ($0 as NSString).size(withAttributes: [.font: font]).width }.max()!, line = size * 1.12
  let box = CGRect(x: x - 14, y: y - 12, width: w + 28, height: line * Double(letters.count) + 22)
  glow(c, box.midX, box.midY, max(box.width, box.height) * 1.1, hex, 0.42)
  c.setFillColor(color(0x0a0620, 0.88)); c.fill(box)
  NSGraphicsContext.current = NSGraphicsContext(cgContext: c, flipped: false)
  c.saveGState(); c.setShadow(offset: .zero, blur: 24, color: color(hex))
  c.setStrokeColor(color(hex)); c.setLineWidth(3.5); c.stroke(box.insetBy(dx: 4, dy: 4))
  let ink = NSColor(cgColor: color(hex))!.blended(withFraction: 0.55, of: .white)!
  for pass in 0..<2 { _ = pass
    for (i, s) in letters.enumerated() {
      let lw = (s as NSString).size(withAttributes: [.font: font]).width
      (s as NSString).draw(at: CGPoint(x: x + (w - lw) / 2, y: box.maxY - 12 - line * Double(i + 1)), withAttributes: [.font: font, .foregroundColor: ink])
    }
  }
  c.restoreGState()
}
sign("네온시티", 2520, 640, 78, 0xff2e97, upright: true)
sign("JERA", 2150, 560, 74, 0x19e3ff, upright: false)
sign("라멘", 830, 600, 70, 0xffb03a, upright: true)
sign("電脳", 110, 820, 84, 0x19e3ff, upright: true)
sign("24H", 620, 480, 56, 0xb14bff, upright: false)
sign("심야", 1880, 470, 52, 0xff2e97, upright: true)

// Traffic in the air
for _ in 0..<16 {
  let x = rnd(0, W), y = rnd(street + 520, H - 260), len = rnd(60, 240), hex = rnd() < 0.5 ? 0xff5577 : 0x9fefff, way = rnd() < 0.5 ? 1.0 : -1.0
  c.saveGState(); c.clip(to: CGRect(x: min(x, x + len * way), y: y, width: len, height: 2.5))
  gradient(c, [(0, color(hex, 0)), (1, color(hex, 0.9))], from: CGPoint(x: x, y: y), to: CGPoint(x: x + len * way, y: y)); c.restoreGState()
  glow(c, x + len * way, y + 1, 14, hex, 0.9)
}

// The wet street shows the city upside down, smeared.
let ci = CIContext(options: [.workingColorSpace: space])
let city = CIImage(cgImage: c.makeImage()!)
let mirror = city.transformed(by: CGAffineTransform(a: 1, b: 0, c: 0, d: -0.55, tx: 0, ty: street * 1.55))
  .clampedToExtent().applyingFilter("CIMotionBlur", parameters: ["inputRadius": 34, "inputAngle": Double.pi / 2])
  .applyingFilter("CIColorControls", parameters: ["inputBrightness": -0.06, "inputSaturation": 1.25])
  .cropped(to: CGRect(x: 0, y: 0, width: W, height: street))
let bloom = mirror.composited(over: city).clampedToExtent()
  .applyingFilter("CIBloom", parameters: ["inputRadius": 22, "inputIntensity": 0.55]).cropped(to: CGRect(x: 0, y: 0, width: W, height: H))
c.draw(ci.createCGImage(bloom, from: CGRect(x: 0, y: 0, width: W, height: H))!, in: CGRect(x: 0, y: 0, width: W, height: H))
gradient(c, [(0, color(0x05030f, 0.75)), (1, color(0x05030f, 0.1))], from: .zero, to: CGPoint(x: 0, y: street))

// Rain
c.setLineCap(.round)
for _ in 0..<1500 {
  let x = rnd(-50, W + 50), y = rnd(0, H), l = rnd(18, 70)
  c.setStrokeColor(color(0xbfd4ff, rnd(0.03, 0.17))); c.setLineWidth(rnd(0.8, 1.8))
  c.move(to: CGPoint(x: x, y: y)); c.addLine(to: CGPoint(x: x - l * 0.16, y: y - l)); c.strokePath()
}
let rep = NSBitmapImageRep(cgImage: c.makeImage()!)
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))

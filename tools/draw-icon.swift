import AppKit

let png = URL(fileURLWithPath: CommandLine.arguments[1])
let iconset = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
let darkPNG = URL(fileURLWithPath: CommandLine.arguments[3])
try FileManager.default.createDirectory(at: iconset, withIntermediateDirectories: true)

func render(size: Int, dark: Bool = false) -> Data {
    let bitmap = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8,
        samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
        bytesPerRow: 0, bitsPerPixel: 0
    )!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    let context = NSGraphicsContext.current!.cgContext
    let scale = CGFloat(size) / 1024
    context.scaleBy(x: scale, y: scale)

    let deepGreen = NSColor(srgbRed: 0.02, green: 0.54, blue: 0.33, alpha: 1)
    let chatGreen = NSColor(srgbRed: 0, green: 196.0 / 255, blue: 114.0 / 255, alpha: 1)
    let tile = NSBezierPath(roundedRect: NSRect(x: 83, y: 83, width: 858, height: 858),
                            xRadius: 205, yRadius: 205)
    if dark {
        NSColor(srgbRed: 0.075, green: 0.08, blue: 0.08, alpha: 1).setFill()
        tile.fill()
    } else {
        NSGradient(starting: deepGreen, ending: chatGreen)!.draw(in: tile, angle: 62)
    }

    let bubble = NSBezierPath(roundedRect: NSRect(x: 266, y: 353, width: 492, height: 326),
                              xRadius: 104, yRadius: 104)
    let tail = NSBezierPath()
    tail.move(to: NSPoint(x: 369, y: 404))
    tail.line(to: NSPoint(x: 369, y: 274))
    tail.line(to: NSPoint(x: 515, y: 389))
    tail.close()
    let bubbleColor = dark ? chatGreen : NSColor(srgbRed: 0.96, green: 1, blue: 0.98, alpha: 1)
    bubbleColor.setFill()
    tail.fill()
    bubble.fill()

    let smile = NSBezierPath()
    smile.move(to: NSPoint(x: 412, y: 545))
    smile.curve(to: NSPoint(x: 612, y: 545), controlPoint1: NSPoint(x: 457, y: 455),
                 controlPoint2: NSPoint(x: 567, y: 455))
    smile.lineWidth = 37
    smile.lineCapStyle = .round
    let smileColor = dark ? NSColor(srgbRed: 0.02, green: 0.17, blue: 0.10, alpha: 1) : deepGreen
    smileColor.setStroke()
    smile.stroke()

    NSGraphicsContext.restoreGraphicsState()
    return bitmap.representation(using: .png, properties: [:])!
}

try render(size: 256).write(to: png)
try render(size: 256, dark: true).write(to: darkPNG)
for size in [16, 32, 128, 256, 512] {
    try render(size: size).write(to: iconset.appendingPathComponent("icon_\(size)x\(size).png"))
    try render(size: 2 * size).write(to: iconset.appendingPathComponent("icon_\(size)x\(size)@2x.png"))
}

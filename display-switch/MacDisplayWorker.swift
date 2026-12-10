import CoreGraphics
import Foundation
import IOKit

func matchesHub() -> Bool? {
    var iterator: io_iterator_t = 0
    guard IOServiceGetMatchingServices(kIOMainPortDefault, IOServiceMatching("IOUSBHostDevice"), &iterator) == KERN_SUCCESS else { return nil }
    defer { IOObjectRelease(iterator) }
    while true {
        let device = IOIteratorNext(iterator)
        if device == IO_OBJECT_NULL { return false }
        defer { IOObjectRelease(device) }
        func number(_ name: String) -> UInt32? {
            (IORegistryEntryCreateCFProperty(device, name as CFString, kCFAllocatorDefault, 0)?
                .takeRetainedValue() as? NSNumber)?.uint32Value
        }
        if number("locationID") == 0x00100000 && number("idVendor") == 0x1a40 && number("idProduct") == 0x0101 { return true }
    }
}

func displayPair() -> (letv: CGDirectDisplayID, redmi: CGDirectDisplayID)? {
    var size: UInt32 = 0
    guard CGGetOnlineDisplayList(0, nil, &size) == .success else { return nil }
    var ids = [CGDirectDisplayID](repeating: 0, count: Int(size))
    guard CGGetOnlineDisplayList(size, &ids, &size) == .success else { return nil }
    let one = ids.filter { CGDisplayVendorNumber($0) == 9747 && CGDisplayModelNumber($0) == 9984 }
    let two = ids.filter { CGDisplayVendorNumber($0) == 25001 && CGDisplayModelNumber($0) == 13489 }
    guard one.count == 1, two.count == 1 else { return nil }
    return (one[0], two[0])
}

func adjust(_ target: String) -> Bool {
    guard let (letv, redmi) = displayPair() else { return false }
    let existing = CGDisplayMirrorsDisplay(redmi)
    guard CGMainDisplayID() == letv, existing == kCGNullDirectDisplay || existing == letv else { return false }
    let mirror = target == "mirror"
    if mirror == (existing == letv) { return true }
    var config: CGDisplayConfigRef?
    guard CGBeginDisplayConfiguration(&config) == .success, let config else { return false }
    guard CGConfigureDisplayMirrorOfDisplay(config, redmi, mirror ? letv : kCGNullDirectDisplay) == .success else {
        CGCancelDisplayConfiguration(config)
        return false
    }
    if !mirror {
        let width = Int32(CGDisplayBounds(letv).width)
        guard CGConfigureDisplayOrigin(config, letv, 0, 0) == .success,
              CGConfigureDisplayOrigin(config, redmi, width, 0) == .success else {
            CGCancelDisplayConfiguration(config)
            return false
        }
    }
    return CGCompleteDisplayConfiguration(config, .forSession) == .success
}

guard CommandLine.arguments.count == 2 else { exit(2) }
switch CommandLine.arguments[1] {
case "sample":
    guard let pair = displayPair(), let hub = matchesHub() else { exit(1) }
    print("\(hub ? "present" : "absent") \(CGDisplayMirrorsDisplay(pair.redmi) == pair.letv ? "mirror" : "extend")")
case "mirror", "extend":
    guard adjust(CommandLine.arguments[1]) else { exit(1) }
    print("ok")
default:
    exit(2)
}


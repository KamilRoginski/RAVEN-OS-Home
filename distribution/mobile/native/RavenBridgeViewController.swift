import Capacitor
import Foundation
import HomeKit
import Network
import Security

final class RavenBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(RavenHubPlugin())
    }
}

@objc(RavenHubPlugin)
public final class RavenHubPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "RavenHubPlugin"
    public let jsName = "RavenHub"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "homeKitHomes", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "homeKitRead", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "homeKitClose", returnType: CAPPluginReturnPromise)
    ]

    private let appleHome = AppleHomeSession()

    @objc func homeKitHomes(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.appleHome.discover(call) }
    }

    @objc func homeKitRead(_ call: CAPPluginCall) {
        DispatchQueue.main.async { self.appleHome.read(call) }
    }

    @objc func homeKitClose(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.appleHome.close()
            call.resolve([:])
        }
    }

    @objc func read(_ call: CAPPluginCall) {
        guard let provider = call.getString("provider"), ["homey","assistant"].contains(provider),
              let address = call.getString("address"), let ip = IPv4Address(address),
              Self.privateAddress(address), let key = call.getString("key"),
              (1...4096).contains(key.utf8.count), key.utf8.allSatisfy({ (33...126).contains($0) })
        else {
            call.reject("Check the provider, private IPv4 address and credential.", "400")
            return
        }
        let homey = provider == "homey"
        let port = call.getInt("port") ?? (homey ? 443 : 8123)
        let name = homey ? address.replacingOccurrences(of: ".", with: "-") + ".homey.homeylocal.com"
                         : (call.getString("hostname") ?? "")
        guard port == 443 || (!homey && port == 8123),
              name.isEmpty || Self.validHostname(name),
              let endpointPort = NWEndpoint.Port(rawValue: UInt16(port))
        else {
            call.reject("Check the HTTPS port and certificate hostname.", "400")
            return
        }
        let host = name.isEmpty ? address : name.lowercased()
        let authority = host + (port == 443 ? "" : ":\(port)")
        let path = homey ? "/api/manager/devices/device/" : "/api/states"
        let request = "GET \(path) HTTP/1.1\r\nHost: \(authority)\r\nAccept: application/json\r\n" +
            "Authorization: Bearer \(key)\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n"

        // A numeric endpoint pins the socket. TLS still presents SNI and
        // validates the trusted chain and the exact DNS name (or IP SAN).
        let tls = NWProtocolTLS.Options()
        let options = tls.securityProtocolOptions
        sec_protocol_options_set_min_tls_protocol_version(options, .TLSv12)
        if !name.isEmpty { sec_protocol_options_set_tls_server_name(options, host) }
        sec_protocol_options_set_verify_block(options, { _, reference, complete in
            let trust = sec_trust_copy_ref(reference).takeRetainedValue()
            let policy = SecPolicyCreateSSL(true, host as CFString)
            complete(SecTrustSetPolicies(trust, policy) == errSecSuccess &&
                     SecTrustSetNetworkFetchAllowed(trust, false) == errSecSuccess &&
                     SecTrustEvaluateWithError(trust, nil))
        }, DispatchQueue.global(qos: .utility))
        let parameters = NWParameters(tls: tls, tcp: NWProtocolTCP.Options())
        parameters.preferNoProxies = true
        parameters.prohibitedInterfaceTypes = [.cellular]
        let connection = NWConnection(host: .ipv4(ip), port: endpointPort, using: parameters)
        HubRead(connection, call, homey).start(Data(request.utf8))
    }

    private static func privateAddress(_ address: String) -> Bool {
        let parts = address.split(separator: ".", omittingEmptySubsequences: false)
        let bytes = parts.compactMap { UInt8($0) }
        guard parts.count == 4, bytes.count == 4,
              bytes.map({ String($0) }).joined(separator: ".") == address else { return false }
        return bytes[0] == 10 || (bytes[0] == 172 && (16...31).contains(bytes[1])) ||
               (bytes[0] == 192 && bytes[1] == 168)
    }

    private static func validHostname(_ name: String) -> Bool {
        let labels = name.split(separator: ".", omittingEmptySubsequences: false)
        guard name.utf8.count <= 253, labels.count > 1, labels.last?.first?.isLetter == true else { return false }
        return labels.allSatisfy { label in
            (1...63).contains(label.utf8.count) && label.first != "-" && label.last != "-" &&
            label.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-") }
        }
    }
}

// All state is confined to the main queue. Creating HMHomeManager can prompt
// for access, so it only happens in response to an explicit discovery request.
private final class AppleHomeSession: NSObject, HMHomeManagerDelegate {
    private var manager: HMHomeManager?
    private var discovery: CAPPluginCall?
    private var loaded = false
    private var denied = false
    private var selected: UUID?
    private var pending: AppleHomeRead?

    func close(denied: Bool = false) {
        self.denied = denied
        let message = denied ? "Apple Home access denied." : "Apple Home connection closed."
        let code = denied ? "403" : "401"
        manager?.delegate = nil
        manager = nil
        loaded = false
        selected = nil
        discovery?.reject(message, code)
        discovery = nil
        pending?.call.reject(message, code)
        pending = nil
    }

    func discover(_ call: CAPPluginCall) {
        close()
        discovery = call
        let current = HMHomeManager()
        manager = current
        current.delegate = self
        checkAccess(current)
        DispatchQueue.main.asyncAfter(deadline: .now() + 60) { [weak self, weak current] in
            guard let self = self, let current = current,
                  self.manager === current, let request = self.discovery else { return }
            self.discovery = nil
            self.close()
            request.reject("Apple Home did not finish loading.", "502")
        }
    }

    func homeManagerDidUpdateHomes(_ manager: HMHomeManager) {
        guard manager === self.manager else { return }
        loaded = true
        checkAccess(manager)
    }

    func homeManager(_ manager: HMHomeManager, didUpdate status: HMHomeManagerAuthorizationStatus) {
        guard manager === self.manager else { return }
        checkAccess(manager)
    }

    private func checkAccess(_ manager: HMHomeManager) {
        let status = manager.authorizationStatus
        if status.contains(.restricted) || (status.contains(.determined) && !status.contains(.authorized)) {
            close(denied: true)
            return
        }
        guard loaded, status.contains(.authorized), let request = discovery else { return }
        discovery = nil
        let homes = manager.homes.map { ["id": $0.uniqueIdentifier.uuidString, "name": $0.name] }
        request.resolve(["homes": homes])
    }

    func read(_ call: CAPPluginCall) {
        guard let manager = manager, loaded, discovery == nil else {
            call.reject("Reconnect Apple Home.", denied ? "403" : "401")
            return
        }
        guard manager.authorizationStatus.contains(.authorized) else {
            close(denied: true)
            call.reject("Apple Home access denied.", "403")
            return
        }
        guard pending == nil else { call.reject("Apple Home is refreshing.", "502"); return }
        guard let id = call.getString("homeId"), let uuid = UUID(uuidString: id),
              selected == nil || selected == uuid,
              let home = manager.homes.first(where: { $0.uniqueIdentifier == uuid }) else {
            close()
            call.reject("Select an available Apple Home.", "401")
            return
        }
        selected = uuid
        let batch = AppleHomeRead(home, call)
        pending = batch
        // A slow accessory never blocks the whole dashboard. Unread values
        // are returned as unavailable, and late responses cannot be reused.
        DispatchQueue.main.asyncAfter(deadline: .now() + 10) { [weak self, weak batch] in
            guard let batch = batch else { return }
            self?.finish(batch)
        }
        batch.start { [weak self] completed in self?.finish(completed) }
    }

    private func finish(_ batch: AppleHomeRead) {
        guard batch === pending, let manager = manager else { return }
        guard manager.authorizationStatus.contains(.authorized) else { close(denied: true); return }
        guard manager.homes.contains(where: { $0.uniqueIdentifier == batch.home.uniqueIdentifier })
        else { close(); return }
        pending = nil
        batch.resolve()
    }
}

private final class AppleHomeRead {
    let home: HMHome
    let call: CAPPluginCall
    private struct Channel {
        let accessory: HMAccessory
        let characteristic: HMCharacteristic
        let kind: String
        let title: String
        let units: String
        var value: Any = NSNull()
        var timestamp: String?
    }
    private var channels: [Channel] = []
    private var next = 0
    private var active = 0
    private let clock = ISO8601DateFormatter()

    init(_ home: HMHome, _ call: CAPPluginCall) {
        self.home = home
        self.call = call
        // Limit both the accessory categories and the readable characteristics.
        // Never send a complete accessory graph, camera, lock, scene or user list.
        let allowed: Set<String> = [
            HMAccessoryCategoryTypeLightbulb, HMAccessoryCategoryTypeOutlet,
            HMAccessoryCategoryTypeSwitch, HMAccessoryCategoryTypeProgrammableSwitch,
            HMAccessoryCategoryTypeFan, HMAccessoryCategoryTypeSensor,
            HMAccessoryCategoryTypeThermostat, HMAccessoryCategoryTypeAirConditioner,
            HMAccessoryCategoryTypeAirHeater, HMAccessoryCategoryTypeAirHumidifier,
            HMAccessoryCategoryTypeAirDehumidifier, HMAccessoryCategoryTypeAirPurifier
        ]
        for accessory in home.accessories where allowed.contains(accessory.category.categoryType) {
            for service in accessory.services {
                for c in service.characteristics where c.properties.contains(HMCharacteristicPropertyReadable) {
                    let type: (kind: String, units: String, label: String)
                    switch c.characteristicType {
                    case HMCharacteristicTypePowerState:
                        // Boolean power state is never a wattage measurement.
                        type = ("onoff", "", "Power")
                    case HMCharacteristicTypeCurrentTemperature:
                        type = ("measure_temperature", "°C", "Temperature")
                    case HMCharacteristicTypeBatteryLevel:
                        type = ("measure_battery", "%", "Accessory battery")
                    default: continue
                    }
                    let title = service.name == accessory.name ? type.label : "\(service.name) · \(type.label)"
                    channels.append(Channel(accessory: accessory, characteristic: c, kind: type.kind,
                                            title: title, units: type.units))
                }
            }
        }
    }

    // Read the characteristic before using its value. Cached values from a
    // previous request must not be presented as a fresh response after failure.
    func start(completion: @escaping (AppleHomeRead) -> Void) {
        while active < 12 && next < channels.count {
            let index = next
            next += 1
            guard channels[index].accessory.isReachable else { continue }
            active += 1
            channels[index].characteristic.readValue { [weak self] error in
                DispatchQueue.main.async {
                    guard let self = self else { return }
                    self.active -= 1
                    if error == nil { self.record(index) }
                    self.start(completion: completion)
                }
            }
        }
        if active == 0 { completion(self) }
    }

    private func record(_ index: Int) {
        let channel = channels[index]
        guard let number = channel.characteristic.value as? NSNumber,
              number.doubleValue.isFinite else { return }
        switch channel.kind {
        case "onoff":
            guard number.doubleValue == 0 || number.doubleValue == 1 else { return }
            channels[index].value = number.boolValue
        case "measure_battery":
            guard (0.0...100.0).contains(number.doubleValue) else { return }
            channels[index].value = number.doubleValue
        default: channels[index].value = number.doubleValue
        }
        channels[index].timestamp = clock.string(from: Date())
    }

    func resolve() {
        var devices: [String: Any] = [:]
        let grouped = Dictionary(grouping: channels) { $0.accessory.uniqueIdentifier.uuidString }
        for (id, items) in grouped {
            guard let device = items.first?.accessory,
                  home.accessories.contains(where: { $0.uniqueIdentifier == device.uniqueIdentifier }) else { continue }
            var capabilities: [String: Any] = [:]
            for item in items {
                let key = item.kind + "." + item.characteristic.uniqueIdentifier.uuidString
                var reading: [String: Any] = ["title": item.title, "units": item.units, "value": item.value]
                if let time = item.timestamp { reading["lastUpdated"] = time }
                capabilities[key] = reading
            }
            let available = device.isReachable && items.contains(where: { $0.timestamp != nil })
            devices[id] = ["id": id, "name": device.name, "class": "homekit",
                           "available": available, "capabilitiesObj": capabilities] as [String: Any]
        }
        call.resolve(["identity": home.uniqueIdentifier.uuidString, "devices": devices])
    }
}

// One bounded HTTP/1.1 response, no cookies, persistence, redirect or retry.
// Network.framework is used so the destination and TLS name can differ.
private final class HubRead {
    private let queue = DispatchQueue(label: "app.ravenos.home.read")
    private let connection: NWConnection
    private let call: CAPPluginCall
    private let homey: Bool
    private var bytes = Data()
    private var done = false
    private static let limit = 16 * 1024 * 1024
    private static let crlf = Data([13,10])
    private static let boundary = Data([13,10,13,10])

    init(_ connection: NWConnection, _ call: CAPPluginCall, _ homey: Bool) {
        self.connection = connection
        self.call = call
        self.homey = homey
    }

    func start(_ request: Data) {
        connection.stateUpdateHandler = { [self] state in
            guard !done else { return }
            switch state {
            case .ready:
                connection.stateUpdateHandler = nil
                connection.send(content: request, completion: .contentProcessed { [self] error in
                    if error != nil { finish() } else { receive() }
                })
            case .failed, .cancelled: finish()
            default: break
            }
        }
        queue.asyncAfter(deadline: .now() + 12) { [weak self] in self?.finish() }
        connection.start(queue: queue)
    }

    private func receive() {
        guard !done else { return }
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [self] data, _, ended, error in
            guard !done else { return }
            if let data = data { bytes.append(data) }
            guard bytes.count <= Self.limit + 1024 * 1024 else { finish(); return }
            if ended { parse() }
            else if error != nil { finish() }
            else { receive() }
        }
    }

    private func parse() {
        guard let range = bytes.range(of: Self.boundary), range.lowerBound <= 65536,
              let header = String(data: bytes[..<range.lowerBound], encoding: .isoLatin1) else { finish(); return }
        let lines = header.components(separatedBy: "\r\n")
        let parts = lines[0].split(separator: " ")
        guard parts.count >= 2, ["HTTP/1.0", "HTTP/1.1"].contains(String(parts[0])) else { finish(); return }
        guard parts[1] == "200" else { finish(denied: parts[1] == "401" || parts[1] == "403"); return }
        var headers = [String:String]()
        for line in lines.dropFirst() {
            guard let colon = line.firstIndex(of: ":") else { finish(); return }
            let name = line[..<colon].lowercased()
            guard ["transfer-encoding", "content-encoding", "content-length", "x-homey-id"].contains(name) else { continue }
            guard headers[name] == nil else { finish(); return }
            headers[name] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
        }
        guard (headers["content-encoding"] ?? "identity").lowercased() == "identity" else { finish(); return }
        var body = Data(bytes[range.upperBound...])
        if let encoding = headers["transfer-encoding"] {
            guard encoding.lowercased() == "chunked", headers["content-length"] == nil,
                  let decoded = Self.decodeChunks(body) else { finish(); return }
            body = decoded
        } else if let size = headers["content-length"], Int(size) != body.count {
            finish(); return
        }
        guard body.count <= Self.limit, let devices = try? JSONSerialization.jsonObject(with: body),
              (homey ? devices is [String:Any] : devices is [Any]) else { finish(); return }
        var result: [String:Any] = ["devices":devices]
        if homey, let id = headers["x-homey-id"], id.count <= 256 { result["identity"] = id }
        finish(result)
    }

    private static func decodeChunks(_ data: Data) -> Data? {
        var result = Data()
        var offset = 0
        while offset < data.count {
            guard let line = data.range(of: crlf, in: offset..<data.count), line.lowerBound-offset <= 1024,
                  let text = String(data: data[offset..<line.lowerBound], encoding: .ascii),
                  let count = Int(text.prefix(while: { $0 != ";" }), radix: 16),
                  count >= 0, count <= limit-result.count else { return nil }
            offset = line.upperBound
            let end = offset+count
            guard end+2 <= data.count, data[end..<(end+2)] == crlf else { return nil }
            if count == 0 { return end+2 == data.count ? result : nil }
            result.append(data[offset..<end])
            offset = end+2
        }
        return nil
    }

    private func finish(_ result: [String:Any]? = nil, denied: Bool = false) {
        guard !done else { return }
        done = true
        connection.stateUpdateHandler = nil
        connection.cancel()
        if let result = result { call.resolve(result) }
        else if denied { call.reject("Hub denied access. Check the credential and read permissions.", "403") }
        else { call.reject("Check your hub address, local network access and trusted TLS certificate.", "502") }
    }
}

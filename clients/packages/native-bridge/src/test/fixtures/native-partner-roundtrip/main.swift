import Foundation

let encoder = JSONEncoder()
encoder.outputFormatting = [.sortedKeys]
let decoder = JSONDecoder()

func expectDecodeFailure<Value: Decodable>(
    _ type: Value.Type,
    json: String,
    label: String
) {
    if let _ = try? decoder.decode(type, from: Data(json.utf8)) {
        fatalError("\(label) unexpectedly decoded")
    }
}

let menu = TildeStatusMenuHostFrame.show(
    requestId: "request-1",
    closeId: nil,
    iconPath: "/resources/TildeTemplate.png",
    openId: nil,
    rows: [
        TildeStatusMenuShowRow(id: "open-tilde", kind: .item, shortcut: "⌥ Space", title: "Open Tilde"),
        TildeStatusMenuShowRow(kind: .separator),
        TildeStatusMenuShowRow(detail: "40% · resets in 2h", fraction: 0.4, kind: .meter, title: "5-hour", tone: .normal),
    ],
    toolTip: "Tilde is running",
    width: 260
)
let menuData = try encoder.encode(menu)
let menuObject = try JSONSerialization.jsonObject(with: menuData) as? [String: Any]
precondition(menuObject?["kind"] as? String == "status-menu.show")
precondition(menuObject?["protocolVersion"] as? Int == 3)
precondition(menuObject?["closeId"] == nil)
let decodedMenu = try decoder.decode(TildeStatusMenuHostFrame.self, from: menuData)
precondition(decodedMenu == menu)

let select = try decoder.decode(
    TildeStatusMenuClientFrame.self,
    from: Data(#"{"id":"open-tilde","kind":"status-menu.select","protocolVersion":3,"requestId":"select-1"}"#.utf8)
)
precondition(select == .select(requestId: "select-1", id: "open-tilde"))

let additiveFrame = try decoder.decode(
    TildeStatusMenuHostFrame.self,
    from: Data(#"{"kind":"status-menu.hide","protocolVersion":3,"requestId":"request-additive","unexpected":true}"#.utf8)
)
let additiveRoundTripObject = try JSONSerialization.jsonObject(
    with: try encoder.encode(additiveFrame)
) as? [String: Any]
precondition(additiveRoundTripObject?["unexpected"] == nil)

let protocolError = TildeStatusMenuClientFrame.protocolError(
    error: "Unsupported protocol version",
    frameKind: "status-menu.hide",
    receivedProtocolVersion: 2
)
let decodedProtocolError = try decoder.decode(
    TildeStatusMenuClientFrame.self,
    from: try encoder.encode(protocolError)
)
precondition(decodedProtocolError == protocolError)

do {
    _ = try decoder.decode(
        TildeStatusMenuHostFrame.self,
        from: Data(#"{"kind":"status-menu.hide","protocolVersion":1,"requestId":"request-2"}"#.utf8)
    )
    fatalError("version mismatch unexpectedly decoded")
} catch DecodingError.dataCorrupted {
    // Expected: TildeChatProtocolVersion only admits the generated current version.
}

expectDecodeFailure(
    TildeStatusMenuHostFrame.self,
    json: #"{"kind":"status-menu.hide","protocolVersion":3,"requestId":""}"#,
    label: "empty requestId"
)
expectDecodeFailure(
    TildeStatusMenuClientFrame.self,
    json: #"{"error":"Unsupported protocol version","expectedProtocolVersion":3,"frameKind":null,"kind":"status-menu.protocol-error","protocolVersion":3}"#,
    label: "explicit null optional field"
)
expectDecodeFailure(
    TildeStatusMenuHostFrame.self,
    json: #"{"iconPath":"/icon.png","kind":"status-menu.show","protocolVersion":3,"requestId":"narrow","rows":[],"toolTip":"Tilde","width":119}"#,
    label: "menu narrower than its minimum"
)

let invalidCommand = TildeStatusMenuHostFrame.hide(requestId: "")
if (try? encoder.encode(invalidCommand)) != nil {
    fatalError("invalid generated frame unexpectedly encoded")
}

let notch = TildeNotchScenePayload(
    detail: "Generated contract",
    hasActivity: true,
    tasks: [
        TildeNotchScenePayloadTask(
            conversationId: "conversation-1",
            groupId: "group-1",
            id: "task-1",
            status: .inProgress,
            subtitle: "In progress",
            title: "Ship the Notch",
            updatedAt: 1_787_563_200,
            workspaceId: "workspace-1"
        ),
    ],
    title: "Tilde"
)
let notchData = try encoder.encode(notch)
let decodedNotch = try decoder.decode(TildeNotchScenePayload.self, from: notchData)
precondition(decodedNotch == notch)

print("native partner Codable round-trip passed")

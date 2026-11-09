import type {
  ConnectorBridge,
  TildeNativeBridge,
  GeneratedNativeBridge,
  GeneratedNativeBridgeOverrides,
  NativePeerConnection,
  NativePeersBridge,
  NativeStateBridge,
  NativeRendererIdentity,
  SurfacesBridge,
} from "@tilde/native-bridge";
import {
  createGeneratedNativeBridgeMock,
  mergeGeneratedNativeBridgeOverrides,
} from "@tilde/native-bridge";
import { vi } from "vitest";

type TildeNativeBridgeMockOverrides = Omit<
  Partial<TildeNativeBridge>,
  keyof GeneratedNativeBridge | "connector"
> & {
  connector?: Partial<ConnectorBridge>;
  peers?: Partial<NativePeersBridge>;
} & Omit<GeneratedNativeBridgeOverrides, "peers" | "surfaces"> & {
    surfaces?: Partial<SurfacesBridge>;
  };

export function createNativeBridgeMock(
  overrides: TildeNativeBridgeMockOverrides = {}
): TildeNativeBridge {
  const generatedBridge = mergeGeneratedNativeBridgeOverrides(
    createGeneratedNativeBridgeMock({
      command: (implementation) => vi.fn(implementation) as typeof implementation,
      event: (implementation) => vi.fn(implementation) as typeof implementation,
      state: (getSnapshot) => createNativeStateBridgeMock(getSnapshot),
    }),
    overrides
  );
  const connector: ConnectorBridge = {
    status: vi.fn(async () => ({
      available: false,
      configured: false,
      installed: false,
      running: false,
      reason: "Connector is unavailable in this test runtime.",
    })),
    configure: vi.fn(async () => ({
      available: false,
      configured: false,
      installed: false,
      running: false,
      reason: "Connector is unavailable in this test runtime.",
    })),
    start: vi.fn(async () => ({
      available: false,
      configured: false,
      installed: false,
      running: false,
      reason: "Connector is unavailable in this test runtime.",
    })),
    stop: vi.fn(async () => ({
      available: false,
      configured: false,
      installed: false,
      running: false,
      reason: "Connector is unavailable in this test runtime.",
    })),
    restart: vi.fn(async () => ({
      available: false,
      configured: false,
      installed: false,
      running: false,
      reason: "Connector is unavailable in this test runtime.",
    })),
    uninstall: vi.fn(async () => ({
      available: false,
      configured: false,
      installed: false,
      running: false,
      reason: "Connector is unavailable in this test runtime.",
    })),
    ...overrides.connector,
  };
  const surfaces: SurfacesBridge = {
    ...generatedBridge.surfaces,
    list: generatedBridge.surfaces.state,
    ...overrides.surfaces,
  };
  const self: NativeRendererIdentity = {
    role: "unknown",
    windowId: "web",
    ...overrides.self,
  };
  const peers: NativePeersBridge = {
    connect: vi.fn(async () =>
      createMockPeerConnection(self)
    ) as NativePeersBridge["connect"],
    onConnection: vi.fn(() => () => {}),
    ...overrides.peers,
  };

  return {
    platform: "web",
    os: "unknown",
    ...overrides,
    ...generatedBridge,
    self,
    surfaces,
    peers,
    connector,
  };
}

function createMockPeerConnection(peer: NativeRendererIdentity): NativePeerConnection {
  return {
    channelId: "peer_mock",
    close: vi.fn(),
    notify: {},
    onClose: vi.fn(() => () => {}),
    peer,
    remote: {},
    side: "initiator",
  };
}

export function installNativeBridgeMock(
  overrides: TildeNativeBridgeMockOverrides = {}
) {
  const bridge = createNativeBridgeMock(overrides);
  globalThis.tildeNative = bridge;
  return bridge;
}

export function createNativeStateBridgeMock<Snapshot, GetInput = void>(
  getSnapshot: (input: GetInput) => Promise<Snapshot> | Snapshot
): NativeStateBridge<Snapshot, GetInput> {
  const get = vi.fn(async (input: GetInput) => getSnapshot(input));
  const bridge = Object.assign(get, {
    get,
    subscribe: vi.fn(
      (listener: (snapshot: Snapshot) => void, replayInput: GetInput) => {
        void get(replayInput).then(listener);
        return () => {};
      }
    ),
  });

  return bridge as unknown as NativeStateBridge<Snapshot, GetInput>;
}

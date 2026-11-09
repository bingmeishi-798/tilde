/// <reference lib="dom" />
import { contextBridge, ipcRenderer, webUtils } from "electron";
import { installTildeNativeMainWorldBridge } from "./native-bridge-main-world";
import { createNativeBridgePreload } from "./native-bridge";

const nativeBridgePreloadKey = "__tildeNativePreload";

if (window.top === window) {
  contextBridge.exposeInMainWorld(
    nativeBridgePreloadKey,
    createNativeBridgePreload(ipcRenderer, {
      getPathForFile: webUtils.getPathForFile,
    })
  );
  contextBridge.executeInMainWorld({
    args: [nativeBridgePreloadKey, "tildeNative"],
    func: installTildeNativeMainWorldBridge,
  });
}

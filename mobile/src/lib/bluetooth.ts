import { NativeModules, PermissionsAndroid, Platform } from "react-native";
import { NativeBtDevice } from "../types";

const NativeBt = NativeModules.SoulBluetooth as
  | {
      getBridgeId: () => Promise<string>;
      getServiceState: () => Promise<{ running: boolean; status: string; bluetoothEnabled: boolean }>;
      startBridgeService: (url: string, token: string) => Promise<boolean>;
      stopBridgeService: () => Promise<boolean>;
      listPairedDevices: () => Promise<NativeBtDevice[]>;
      scanBleDevices: (durationMs: number) => Promise<NativeBtDevice[]>;
      connectGattDevice: (address: string) => Promise<{ ok: boolean; servicesCount: number }>;
    }
  | undefined;

export async function requestAndroidBridgePermissions(): Promise<boolean> {
  if (Platform.OS !== "android") return true;
  const perms: string[] = [PermissionsAndroid.PERMISSIONS.RECORD_AUDIO];
  if (Number(Platform.Version) >= 31) {
    perms.push(
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
    );
  } else {
    perms.push(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
  }
  if (Number(Platform.Version) >= 33 && PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS) {
    perms.push(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
  }
  try {
    const res = await PermissionsAndroid.requestMultiple(perms as never);
    return Object.values(res).every((v) => v === PermissionsAndroid.RESULTS.GRANTED);
  } catch {
    return false;
  }
}

async function hasBluetoothConnectPermission(): Promise<boolean> {
  if (Platform.OS !== "android") return true;
  try {
    if (Number(Platform.Version) >= 31 && PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT) {
      return await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT);
    }
    return await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
  } catch {
    return false;
  }
}

export async function getNativeBridgeId(): Promise<string> {
  if (!NativeBt) return "rn-phone-preview";
  try {
    return await NativeBt.getBridgeId();
  } catch {
    return "rn-phone-fallback";
  }
}

export async function getNativeBridgeState() {
  if (!NativeBt) return { running: false, status: "Preview mode (install APK on Android)", bluetoothEnabled: false };
  try {
    return await NativeBt.getServiceState();
  } catch {
    return { running: false, status: "Unavailable", bluetoothEnabled: false };
  }
}

export async function startNativeBridge(url: string, token: string) {
  if (!NativeBt) return false;
  try {
    await requestAndroidBridgePermissions();
    return await NativeBt.startBridgeService(url, token);
  } catch {
    return false;
  }
}

export async function stopNativeBridge() {
  if (!NativeBt) return false;
  try {
    return await NativeBt.stopBridgeService();
  } catch {
    return false;
  }
}

export async function listNativeBtDevices(): Promise<NativeBtDevice[]> {
  if (!NativeBt) return [];
  try {
    const granted = await hasBluetoothConnectPermission();
    if (!granted) return [];
    const list = await NativeBt.listPairedDevices();
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export async function scanNativeBleDevices(): Promise<NativeBtDevice[]> {
  if (!NativeBt) return [];
  try {
    await requestAndroidBridgePermissions();
    const list = await Promise.race([
      NativeBt.scanBleDevices(3500),
      new Promise<NativeBtDevice[]>((resolve) => setTimeout(() => resolve([]), 7000)),
    ]);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

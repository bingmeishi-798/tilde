import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { arch, platform } from "node:process";
import { join, resolve } from "node:path";
import { getPackableReleaseConfig } from "../src/release-config";

interface PackageJson {
  version?: string;
}

const appDir = resolve(import.meta.dirname, "..");
const packageJson = JSON.parse(
  readFileSync(resolve(appDir, "package.json"), "utf-8")
) as PackageJson;

const releaseConfig = getPackableReleaseConfig();
const appName = releaseConfig.productName;
const packId = process.env.TILDE_PACK_ID ?? releaseConfig.packId;
const packTitle = process.env.TILDE_PACK_TITLE ?? releaseConfig.productName;
const packVersion = process.env.TILDE_PACK_VERSION ?? packageJson.version ?? "0.0.0";
const outputDir = resolve(
  appDir,
  process.env.TILDE_RELEASES_DIR ?? "Releases",
  releaseConfig.releaseChannel
);
const forgePlatform = process.env.TILDE_FORGE_PLATFORM ?? platform;
const forgeArch = process.env.TILDE_FORGE_ARCH ?? arch;
const forgeOutDir = resolve(appDir, process.env.TILDE_FORGE_OUT_DIR ?? "out");
const forgePackageDir = resolve(
  forgeOutDir,
  `${appName}-${forgePlatform}-${forgeArch}`
);
const mainExe =
  process.env.TILDE_MAIN_EXE ??
  (forgePlatform === "win32"
    ? `${releaseConfig.executableName}.exe`
    : forgePlatform === "darwin"
      ? releaseConfig.executableName
      : undefined);

function findAppBundle(root: string, bundleName: string): string | undefined {
  if (!existsSync(root)) {
    return undefined;
  }

  for (const entry of readdirSync(root)) {
    if (entry === "node_modules" || entry === ".git" || entry === "Releases") {
      continue;
    }

    const path = join(root, entry);
    const stats = statSync(path);

    if (stats.isDirectory() && entry === bundleName) {
      return path;
    }

    if (stats.isDirectory()) {
      const nested = findAppBundle(path, bundleName);
      if (nested) {
        return nested;
      }
    }
  }

  return undefined;
}

function listOutEntries() {
  const outDir = resolve(appDir, "out");
  if (!existsSync(outDir)) {
    return "out directory does not exist";
  }

  return readdirSync(outDir).join(", ");
}

function resolvePackDir() {
  if (process.env.TILDE_PACK_DIR) {
    return resolve(appDir, process.env.TILDE_PACK_DIR);
  }

  if (forgePlatform !== "darwin") {
    return forgePackageDir;
  }

  const bundleName = `${appName}.app`;
  const candidates = [
    resolve(forgePackageDir, bundleName),
    resolve(
      appDir,
      "out",
      `${releaseConfig.packageName}-${forgePlatform}-${forgeArch}`,
      bundleName
    ),
    resolve(
      appDir,
      "out",
      `${releaseConfig.executableName}-${forgePlatform}-${forgeArch}`,
      bundleName
    ),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  const searchRoots = [resolve(appDir, "out"), resolve(appDir, "..", "..")];
  for (const root of searchRoots) {
    const discovered = findAppBundle(root, bundleName);
    if (discovered) {
      return discovered;
    }
  }

  throw new Error(
    `Velopack packDir does not exist. Tried ${candidates.join(", ")}. ` +
      `Current out entries: ${listOutEntries()}`
  );
}

const packDir = resolvePackDir();

const args = [
  "pack",
  "--packId",
  packId,
  "--packTitle",
  packTitle,
  "--packVersion",
  packVersion,
  "--channel",
  releaseConfig.releaseChannel,
  "--packDir",
  packDir,
  "--outputDir",
  outputDir,
];

if (mainExe) {
  args.push("--mainExe", mainExe);
}

if (forgePlatform === "darwin" && process.env.TILDE_MACOS_SIGN === "1") {
  const signIdentity = process.env.TILDE_MACOS_SIGN_IDENTITY;
  const keychain = process.env.TILDE_MACOS_KEYCHAIN;
  const notaryProfile = process.env.TILDE_MACOS_NOTARY_PROFILE;

  if (!signIdentity || !keychain || !notaryProfile) {
    throw new Error(
      "TILDE_MACOS_SIGN=1 requires TILDE_MACOS_SIGN_IDENTITY, TILDE_MACOS_KEYCHAIN, and TILDE_MACOS_NOTARY_PROFILE."
    );
  }

  args.push(
    "--signAppIdentity",
    signIdentity,
    "--signEntitlements",
    resolve(appDir, "build/entitlements.mac.entitlements"),
    "--signDisableDeep",
    "true",
    // Tilde distributes macOS first-install builds as DMGs, not Velopack PKGs.
    "--noInst",
    "true",
    "--keychain",
    keychain,
    "--notaryProfile",
    notaryProfile
  );

  if (process.env.TILDE_MACOS_INSTALL_SIGN_IDENTITY) {
    args.push("--signInstallIdentity", process.env.TILDE_MACOS_INSTALL_SIGN_IDENTITY);
  }
}

console.log(`Packing ${packId} ${packVersion} (${releaseConfig.releaseChannel})`);
console.log(`packDir: ${packDir}`);
console.log(`outputDir: ${outputDir}`);

const result = spawnSync("vpk", args, {
  stdio: "inherit",
});

if (result.error) {
  throw result.error;
}

if (result.status !== 0) {
  throw new Error(`vpk exited with status ${result.status ?? "unknown"}`);
}

// Run on macOS: node clients/apps/electron/scripts/generate-app-icons.mjs
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

if (process.platform !== "darwin") {
  throw new Error("Generate ICNS icons on macOS with iconutil.");
}

const outputDir = fileURLToPath(new URL("../build/icons/", import.meta.url));
const sourceDir = fileURLToPath(
  new URL("../../../assets/brand/tilde/app-icons/", import.meta.url)
);
const temporaryDir = await mkdtemp(join(tmpdir(), "tilde-app-icons-"));

try {
  const artwork = await sharp(join(sourceDir, "tilde.png"))
    .resize(824, 824)
    .png()
    .toBuffer();
  const icon = await sharp({
    create: {
      width: 1024,
      height: 1024,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([
      { input: artwork, left: 100, top: 100 },
      { input: join(sourceDir, "macos-mask.svg"), blend: "dest-in" },
    ])
    .png()
    .toBuffer();

  const iconset = join(temporaryDir, "tilde.iconset");
  await mkdir(iconset);
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const suffix = scale === 2 ? "@2x" : "";
      await sharp(icon)
        .resize(size * scale, size * scale)
        .png()
        .toFile(join(iconset, `icon_${size}x${size}${suffix}.png`));
    }
  }
  const icns = join(temporaryDir, "tilde.icns");
  execFileSync("/usr/bin/iconutil", ["-c", "icns", iconset, "-o", icns]);

  for (const flavor of ["dev", "staging", "prod", "personal"]) {
    const destination = join(outputDir, flavor);
    await mkdir(destination, { recursive: true });
    await copyFile(icns, join(destination, "icon.icns"));
    console.log(`Generated ${flavor} ICNS icon.`);
  }
} finally {
  await rm(temporaryDir, { recursive: true, force: true });
}

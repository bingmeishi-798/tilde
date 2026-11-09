# Builds the local Tilde services or desktop package and clears build caches.
#
#   .\scripts\build-local.ps1 -Target backend
#   .\scripts\build-local.ps1 -Target desktop
#   .\scripts\build-local.ps1 -Target desktop -PackVersion 0.0.12
#   .\scripts\build-local.ps1 -Target clean
#
# `clean` prunes build caches and old Velopack packages.
[CmdletBinding()]
param(
  [ValidateSet("backend", "desktop", "all", "clean")]
  [string]$Target = "backend",

  # Optional space to reserve for reusable Docker build cache.
  [ValidateRange(0, 1024)]
  [int]$CacheReserveGB = 0,

  # Keep the current and previous desktop installer packages.
  [ValidateRange(1, 100)]
  [int]$KeepReleaseVersions = 2,

  # Build a Windows installer after packaging when a version is supplied.
  [string]$PackVersion
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$desktop = Join-Path $root "clients/apps/electron"
$releases = Join-Path $desktop "Releases/personal"
$desktopTemp = $null
$previousTemp = $env:TEMP
$previousTmp = $env:TMP
$previousDownloadCache = $env:TILDE_ELECTRON_BUILD_CACHE
$previousForgeOutput = $env:TILDE_FORGE_OUT_DIR
$previousBuildFlavor = $env:TILDE_BUILD_FLAVOR
$previousApiBaseUrl = $env:TILDE_API_BASE_URL
$previousPackVersion = $env:TILDE_PACK_VERSION

function Remove-OldReleases {
  if (-not (Test-Path $releases)) { return }

  $pattern = '^local\.tilde\.personal-(\d+\.\d+\.\d+)-personal-(full|delta)\.nupkg$'
  $versions = Get-ChildItem $releases -File |
    ForEach-Object {
      if ($_.Name -match $pattern) {
        [pscustomobject]@{ Version = [version]$Matches[1]; File = $_ }
      }
    } |
    Sort-Object Version -Descending

  $keep = @($versions |
    Select-Object -ExpandProperty Version -Unique |
    Select-Object -First $KeepReleaseVersions |
    ForEach-Object { $_.ToString() })
  if ($keep.Count -eq 0) { return }

  $versions |
    Where-Object { $_.Version.ToString() -notin $keep } |
    ForEach-Object {
      Remove-Item $_.File.FullName -Force -ErrorAction SilentlyContinue
    }
}

function Clear-DockerBuildCache {
  Write-Host "Pruning Docker build cache (keep ${CacheReserveGB} GB)..."
  docker builder prune -af --reserved-space "${CacheReserveGB}GB" | Out-Host
  if ($LASTEXITCODE -ne 0) { throw "Docker build cache cleanup failed." }
  docker image prune -f | Out-Host
  if ($LASTEXITCODE -ne 0) { throw "Docker image cache cleanup failed." }
  docker system df
}

function Remove-CacheDirectory([string]$Parent, [string]$Name) {
  $path = Join-Path $Parent $Name
  if (!(Test-Path -LiteralPath $path -PathType Container)) { return }
  $directory = Get-Item -LiteralPath $path
  $parentDirectory = Get-Item -LiteralPath $Parent
  if ($directory.Parent.FullName -ne $parentDirectory.FullName -or
      ($parentDirectory.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
      ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
    throw "Unexpected cache directory: $path"
  }
  Remove-Item -LiteralPath $directory.FullName -Recurse -Force
}

Push-Location $root
try {
  if ($Target -in @("backend", "all")) {
    Write-Host "Building backend images..."
    docker compose build tilde web
    if ($LASTEXITCODE -ne 0) { throw "Backend build failed." }
  }

  if ($Target -in @("desktop", "all")) {
    Write-Host "Packaging desktop app..."
    $tempRoot = if (Test-Path -LiteralPath "D:/codex-temp/tmp" -PathType Container) {
      "D:/codex-temp/tmp"
    } else {
      [IO.Path]::GetTempPath()
    }
    $desktopTemp = New-Item -ItemType Directory -Path (Join-Path $tempRoot "tilde-build-$([guid]::NewGuid())")
    $env:TEMP = $desktopTemp.FullName
    $env:TMP = $desktopTemp.FullName
    $env:TILDE_ELECTRON_BUILD_CACHE = Join-Path $desktopTemp.FullName "electron-downloads"
    if ($PackVersion) { $env:TILDE_FORGE_OUT_DIR = Join-Path $desktopTemp.FullName "package" }
    $env:TILDE_BUILD_FLAVOR = "personal"
    $env:TILDE_API_BASE_URL = "http://127.0.0.1:8081"
    Push-Location $desktop
    try {
      pnpm exec electron-forge package
      if ($LASTEXITCODE -ne 0) { throw "Desktop build failed." }
      if ($PackVersion) {
        $env:TILDE_PACK_VERSION = $PackVersion
        node (Join-Path $root "node_modules/tsx/dist/cli.mjs") ./scripts/pack-velopack.ts
        if ($LASTEXITCODE -ne 0) { throw "Desktop installer build failed." }
      }
    } finally {
      Pop-Location
    }
  }
} finally {
  $env:TEMP = $previousTemp
  $env:TMP = $previousTmp
  $env:TILDE_ELECTRON_BUILD_CACHE = $previousDownloadCache
  $env:TILDE_FORGE_OUT_DIR = $previousForgeOutput
  $env:TILDE_BUILD_FLAVOR = $previousBuildFlavor
  $env:TILDE_API_BASE_URL = $previousApiBaseUrl
  $env:TILDE_PACK_VERSION = $previousPackVersion
  try {
    if ($desktopTemp) { Remove-CacheDirectory $desktopTemp.Parent.FullName $desktopTemp.Name }
    if ($Target -in @("desktop", "all", "clean")) {
      Remove-CacheDirectory $desktop ".vite"
      $nativeCache = Join-Path $desktop ".native-cache"
      foreach ($tool in @("cua-driver", "opendropkit", "synchronicity")) {
        Remove-CacheDirectory $nativeCache $tool
      }
      Remove-OldReleases
    }
    if ($Target -in @("backend", "all", "clean")) { Clear-DockerBuildCache }
  } finally {
    Pop-Location
  }
}

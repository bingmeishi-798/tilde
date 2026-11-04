# Builds the local Comma services or the desktop package, then bounds Docker's
# BuildKit cache so repeated builds do not keep growing docker_data.vhdx.
#
#   .\scripts\build-local.ps1 -Target backend
#   .\scripts\build-local.ps1 -Target desktop
#   .\scripts\build-local.ps1 -Target clean
#
# `clean` only prunes cache and old Velopack packages; it does not stop the
# running stack or delete Docker volumes.
[CmdletBinding()]
param(
  [ValidateSet("backend", "desktop", "all", "clean")]
  [string]$Target = "backend",

  # Keep at most this much BuildKit cache. The rest is disposable.
  [int]$CacheReserveGB = 4,

  # Keep the current and previous desktop installer packages.
  [int]$KeepReleaseVersions = 2
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$releases = Join-Path $root "clients/apps/electron/Releases/personal"

function Remove-OldReleases {
  if (-not (Test-Path $releases)) { return }

  $pattern = '^local\.comma\.personal-(\d+\.\d+\.\d+)-personal-(full|delta)\.nupkg$'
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

function Clear-BuildCache {
  Write-Host "Pruning Docker build cache (keep ${CacheReserveGB} GB)..."
  docker builder prune -f --reserved-space "${CacheReserveGB}GB" | Out-Host
  docker image prune -f | Out-Host
  Remove-OldReleases
  docker system df
}

Push-Location $root
try {
  if ($Target -in @("backend", "all")) {
    Write-Host "Building backend images..."
    docker compose build comma web
    Clear-BuildCache
  }

  if ($Target -in @("desktop", "all")) {
    Write-Host "Packaging desktop app..."
    $env:COMMA_BUILD_FLAVOR = "personal"
    $env:COMMA_API_BASE_URL = "http://127.0.0.1:8081"
    Push-Location "clients/apps/electron"
    try {
      pnpm exec electron-forge package
    } finally {
      Pop-Location
    }
    if ($Target -eq "desktop") { Clear-BuildCache }
  }

  if ($Target -eq "clean") { Clear-BuildCache }
} finally {
  Pop-Location
}

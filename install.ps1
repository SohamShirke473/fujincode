#Requires -Version 5.1
<#
.SYNOPSIS
  Installs FujinCode on Windows from GitHub Releases.
.EXAMPLE
  irm https://raw.githubusercontent.com/SohamShirke473/fujincode/main/install.ps1 | iex
.NOTES
  Env overrides: FUJIN_REPO, FUJIN_VERSION, FUJIN_INSTALL_DIR.
#>
$ErrorActionPreference = "Stop"

$Repo = if ($env:FUJIN_REPO) { $env:FUJIN_REPO } else { "SohamShirke473/fujincode" }
$Version = if ($env:FUJIN_VERSION) { $env:FUJIN_VERSION } else { "latest" }
$InstallDir = if ($env:FUJIN_INSTALL_DIR) {
  $env:FUJIN_INSTALL_DIR
} elseif ($env:LOCALAPPDATA) {
  Join-Path $env:LOCALAPPDATA "Programs\Fujin"
} else {
  Join-Path $HOME ".local\bin"
}

$Arch = switch ($env:PROCESSOR_ARCHITECTURE) {
  "AMD64" { "windows-x64" }
  "ARM64" { "windows-arm64" }
  default { "windows-x64" }
}
$Archive = "fujin-$Arch.zip"
$BaseUrl = if ($Version -eq "latest") {
  "https://github.com/$Repo/releases/latest/download"
} else {
  "https://github.com/$Repo/releases/download/$Version"
}

$TmpDir = Join-Path ([IO.Path]::GetTempPath()) ("fujin-install-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $TmpDir -Force | Out-Null

try {
  $ArchivePath = Join-Path $TmpDir $Archive
  Write-Host "Installing FujinCode ($Arch)..."
  try {
    Invoke-WebRequest -Uri "$BaseUrl/$Archive" -OutFile $ArchivePath -UseBasicParsing
  } catch {
    throw "Failed to download $BaseUrl/$Archive`nMake sure a release has been published at https://github.com/$Repo/releases`n$($_.Exception.Message)"
  }

  # Best-effort checksum verification against SHA256SUMS.txt
  try {
    $SumsPath = Join-Path $TmpDir "SHA256SUMS.txt"
    Invoke-WebRequest -Uri "$BaseUrl/SHA256SUMS.txt" -OutFile $SumsPath -UseBasicParsing -ErrorAction Stop
    $Expected = $null
    foreach ($Line in (Get-Content $SumsPath)) {
      if ($Line -match "^([0-9a-fA-F]{64})\s+$([regex]::Escape($Archive))`$") {
        $Expected = $Matches[1].ToLowerInvariant()
        break
      }
    }
    if ($Expected) {
      $Actual = (Get-FileHash -Algorithm SHA256 -Path $ArchivePath).Hash.ToLowerInvariant()
      if ($Actual -ne $Expected) {
        throw "Checksum mismatch for $Archive (expected $Expected, got $Actual)"
      }
      Write-Host "Checksum verified."
    }
  } catch {
    if ($_.Exception.Message -like "Checksum mismatch*") {
      throw
    }
    Write-Warning "Could not verify checksum (SHA256SUMS.txt unavailable); continuing."
  }

  Expand-Archive -Path $ArchivePath -DestinationPath $TmpDir -Force

  New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
  $Exe = Join-Path $TmpDir "fujin-$Arch\fujin.exe"
  if (-not (Test-Path $Exe)) {
    throw "Unexpected archive contents: $Exe not found"
  }
  Copy-Item $Exe (Join-Path $InstallDir "fujin.exe") -Force
  # `fujincode` alias: a copy works without Developer Mode/admin (unlike symlinks)
  Copy-Item $Exe (Join-Path $InstallDir "fujincode.exe") -Force

  Write-Host "Installed fujin -> $(Join-Path $InstallDir 'fujin.exe')"
  Write-Host "Linked fujincode -> $(Join-Path $InstallDir 'fujincode.exe')"

  $UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
  $Entries = $UserPath -split ";" | Where-Object { $_ }
  if ($Entries -notcontains $InstallDir) {
    [Environment]::SetEnvironmentVariable("Path", (($Entries + $InstallDir) -join ";"), "User")
    Write-Host "Added $InstallDir to your user PATH. Open a new terminal to use it."
  }

  Write-Host ""
  Write-Host "Run ``fujin`` in any project directory to start."
} finally {
  Remove-Item -Recurse -Force $TmpDir -ErrorAction SilentlyContinue
}

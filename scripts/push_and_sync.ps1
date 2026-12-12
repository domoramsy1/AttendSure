# AttendSure Scripts - 3-in-1 Push, Sync & Cross-OS Build Release Manager
# File: D:\AttendSure\scripts\push_and_sync.ps1

<#
.SYNOPSIS
    3-in-1 AttendSure release command: Push + Sync + Cross-OS Build with strict
    auto-increment semantic versioning (1.0.0 -> 999.999.999).

.DESCRIPTION
    Stage 1: Validates CLI tools, computes and syncs the unified version across
             VERSION, Web/Desktop, Mobile (including Android versionCode & iOS
             buildNumber), Backend, and Docs, runs pre-flight tests, and saves a
             clean source backup snapshot to D:\ATTENDSURE SYSTEM\VERSION\v<Version>.
    Stage 2: Stages and commits changes, pushes main to GitHub, and creates +
             pushes the clean annotated Git tag v<Version>.
    Stage 3: Triggers the Cross-OS Desktop/Android GitHub Actions workflow via
             tag v<Version> and launches Expo EAS Mobile cloud builds on
             @ramsy1002/attendsure-mobile-app, then prints direct clickable links.

.EXAMPLE
    .\scripts\push_and_sync.ps1 -SetVersion "1.0.0" -Message "Initial clean release v1.0.0"
.EXAMPLE
    .\scripts\push_and_sync.ps1 -Message "Fix attendance report alignment"
.EXAMPLE
    .\scripts\push_and_sync.ps1 -DryRun
.EXAMPLE
    .\scripts\push_and_sync.ps1 -TestVersionMath
#>

[CmdletBinding()]
param(
    [Alias("Version")]
    [string]$SetVersion = "",

    [switch]$NoBump,

    [Alias("CommitMessage")]
    [string]$Message = "",

    [string]$RemoteUrl = "https://github.com/domoramsy1/AttendSure.git",

    [ValidateSet("all", "android", "ios", "none")]
    [string]$MobileBuild = "all",

    [ValidateSet("preview", "production", "development")]
    [string]$AndroidProfile = "preview",

    [ValidateSet("ios-simulator", "production", "preview")]
    [string]$IosProfile = "ios-simulator",

    [switch]$SkipTests,
    [switch]$SkipBuild,

    [Alias("DryRunTag")]
    [switch]$DryRun,

    [switch]$TestVersionMath
)

$ErrorActionPreference = "Stop"

$SourceDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$VersionFilePath = Join-Path $SourceDir "VERSION"
$VersionBaseDir = "D:\ATTENDSURE SYSTEM\VERSION"
$GitHubRepoSlug = "domoramsy1/AttendSure"
$ExpoProjectOwner = "ramsy1002"
$ExpoProjectSlug = "attendsure-mobile-app"
$ExpoProjectId = "5b0c13cb-7766-4c44-852d-f632bcaaafa8"
$ExpoBuildsUrl = "https://expo.dev/accounts/$ExpoProjectOwner/projects/$ExpoProjectSlug/builds"

$script:START_VERSION = "1.0.0"
$script:MAX_VERSION = "999.999.999"
$script:MIN_VERSION_RANK = 1000000L
$script:MAX_VERSION_RANK = 999999999L
$script:Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

# ==============================================================================
# 1. STRICT SEMANTIC VERSION ENGINE (1.0.0 -> 999.999.999, +0.0.1 ROLLOVER)
# ==============================================================================

function Convert-VersionToParts {
    param([string]$RawVersion)
    if ([string]::IsNullOrWhiteSpace($RawVersion)) {
        throw "Version number cannot be blank. Use a version between 1.0.0 and 999.999.999."
    }
    $clean = $RawVersion.Trim() -replace '^[vV]', ''
    if ($clean -notmatch '^(\d{1,3})\.(\d{1,3})\.(\d{1,3})$') {
        throw "Invalid version '$RawVersion'. Use three whole numbers like 1.0.0 (from 1.0.0 up to 999.999.999)."
    }
    $major = [int]$Matches[1]
    $minor = [int]$Matches[2]
    $patch = [int]$Matches[3]
    if ($major -lt 1 -or $major -gt 999 -or $minor -lt 0 -or $minor -gt 999 -or $patch -lt 0 -or $patch -gt 999) {
        throw "Version '$clean' is out of range. Major must be 1-999, Minor 0-999, and Patch 0-999 (max 999.999.999)."
    }
    return [PSCustomObject]@{
        Major   = $major
        Minor   = $minor
        Patch   = $patch
        Version = "$major.$minor.$patch"
        Rank    = ([long]$major * 1000000L) + ([long]$minor * 1000L) + [long]$patch
    }
}

function Step-SemanticVersion {
    param([string]$CurrentVersion)
    $parts = Convert-VersionToParts -RawVersion $CurrentVersion
    if ($parts.Rank -ge $script:MAX_VERSION_RANK) {
        throw "AttendSure has reached the maximum supported version ($($script:MAX_VERSION)). Cannot auto-increment any further."
    }

    $major = $parts.Major
    $minor = $parts.Minor
    $patch = $parts.Patch + 1

    if ($patch -gt 999) {
        $patch = 0
        $minor += 1
    }
    if ($minor -gt 999) {
        $minor = 0
        $major += 1
    }
    if ($major -gt 999) {
        throw "AttendSure has reached the maximum supported version ($($script:MAX_VERSION)). Cannot auto-increment any further."
    }

    return "$major.$minor.$patch"
}

function Test-SemanticVersionEngine {
    Write-Host "Running AttendSure version auto-increment self-tests..." -ForegroundColor Cyan
    $cases = @(
        @{ In = "1.0.0"; Expected = "1.0.1" },
        @{ In = "1.0.1"; Expected = "1.0.2" },
        @{ In = "1.0.999"; Expected = "1.1.0" },
        @{ In = "1.999.999"; Expected = "2.0.0" },
        @{ In = "999.999.998"; Expected = "999.999.999" }
    )
    foreach ($c in $cases) {
        $actual = Step-SemanticVersion -CurrentVersion $c.In
        if ($actual -ne $c.Expected) {
            throw "Version math self-test FAILED for $($c.In): expected $($c.Expected), got $actual."
        }
        Write-Host "  [PASS] $($c.In) -> $actual" -ForegroundColor Green
    }

    $blocked = $false
    try {
        $null = Step-SemanticVersion -CurrentVersion "999.999.999"
    } catch {
        $blocked = $true
        Write-Host "  [PASS] 999.999.999 blocked cleanly: $($_.Exception.Message)" -ForegroundColor Green
    }
    if (-not $blocked) {
        throw "Version math self-test FAILED: 999.999.999 was not blocked."
    }

    $blockedLow = $false
    try {
        $null = Convert-VersionToParts -RawVersion "0.9.9"
    } catch {
        $blockedLow = $true
        Write-Host "  [PASS] 0.9.9 rejected cleanly: $($_.Exception.Message)" -ForegroundColor Green
    }
    if (-not $blockedLow) {
        throw "Version math self-test FAILED: 0.9.9 was not rejected."
    }

    Write-Host "ALL VERSION MATH SELF-TESTS PASSED." -ForegroundColor Green
}

if ($TestVersionMath) {
    Test-SemanticVersionEngine
    exit 0
}

# ==============================================================================
# 2. TOOL RESOLUTION & HELPERS
# ==============================================================================

function Resolve-ToolPath {
    param(
        [string]$CommandName,
        [string[]]$FallbackPaths = @()
    )
    $cmd = Get-Command $CommandName -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source) {
        return $cmd.Source
    }
    foreach ($p in $FallbackPaths) {
        if ($p -and (Test-Path -LiteralPath $p)) {
            return $p
        }
    }
    return $null
}

function Invoke-NativeAllowStderr {
    param(
        [scriptblock]$Action
    )
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        & $Action
    } finally {
        $ErrorActionPreference = $prevEap
    }
}

function Invoke-CheckedCommand {
    param(
        [string]$Executable,
        [string[]]$Arguments,
        [string]$WorkingDirectory = $SourceDir,
        [string]$Description = ""
    )
    Push-Location $WorkingDirectory
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        & $Executable @Arguments
        $code = $LASTEXITCODE
        if ($code -ne 0) {
            $label = if ($Description) { $Description } else { "$Executable $($Arguments -join ' ')" }
            throw "Command failed (exit $code): $label"
        }
    } finally {
        $ErrorActionPreference = $prevEap
        Pop-Location
    }
}

function Read-CurrentProjectVersion {
    if (Test-Path -LiteralPath $VersionFilePath) {
        $raw = ([System.IO.File]::ReadAllText($VersionFilePath, $script:Utf8NoBom)).Trim()
        if ($raw) {
            return (Convert-VersionToParts -RawVersion $raw).Version
        }
    }
    $webPkg = Join-Path $SourceDir "web\package.json"
    if (Test-Path -LiteralPath $webPkg) {
        $parsed = Get-Content -LiteralPath $webPkg -Raw | ConvertFrom-Json
        if ($parsed.version) {
            return (Convert-VersionToParts -RawVersion ([string]$parsed.version)).Version
        }
    }
    return $script:START_VERSION
}

function Read-CurrentMobileBuildNumber {
    $appJsonPath = Join-Path $SourceDir "mobile\app.json"
    if (-not (Test-Path -LiteralPath $appJsonPath)) {
        return 1
    }
    $appJson = Get-Content -LiteralPath $appJsonPath -Raw | ConvertFrom-Json
    $androidCode = 0
    $iosNum = 0
    if ($appJson.expo -and $appJson.expo.android -and $appJson.expo.android.versionCode) {
        $androidCode = [int]$appJson.expo.android.versionCode
    }
    if ($appJson.expo -and $appJson.expo.ios -and $appJson.expo.ios.buildNumber) {
        [void][int]::TryParse([string]$appJson.expo.ios.buildNumber, [ref]$iosNum)
    }
    $highest = [math]::Max($androidCode, $iosNum)
    if ($highest -lt 1) { return 1 }
    return $highest
}

function Update-JsonRootVersion {
    param(
        [string]$FilePath,
        [string]$NewVersion,
        [int]$MaxOccurrences = 1
    )
    if (-not (Test-Path -LiteralPath $FilePath)) {
        return
    }
    $lines = [System.IO.File]::ReadAllLines($FilePath, $script:Utf8NoBom)
    $updated = 0
    $scanLimit = [math]::Min($lines.Length, 25)

    for ($i = 0; $i -lt $scanLimit -and $updated -lt $MaxOccurrences; $i++) {
        if ($lines[$i] -match '^(\s*"version"\s*:\s*")([^"]+)(".*)$') {
            $lines[$i] = "$($Matches[1])$NewVersion$($Matches[3])"
            $updated += 1
        }
    }

    if ($updated -gt 0) {
        $content = ($lines -join "`n") + "`n"
        [System.IO.File]::WriteAllText($FilePath, $content, $script:Utf8NoBom)
        Write-Host "  Synced version $NewVersion -> $FilePath" -ForegroundColor DarkCyan
    }
}

function Update-MobileAppJsonVersion {
    param(
        [string]$FilePath,
        [string]$NewVersion,
        [int]$NewBuildNumber
    )
    if (-not (Test-Path -LiteralPath $FilePath)) {
        throw "Missing required mobile Expo config: $FilePath"
    }
    $nodeScript = @'
const fs = require('fs');
const filePath = process.argv[1];
const newVersion = process.argv[2];
const newBuild = Number(process.argv[3]);
const expectedOwner = process.argv[4];
const expectedSlug = process.argv[5];
const expectedProjectId = process.argv[6];

const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
if (!data.expo) throw new Error('Invalid mobile/app.json: missing expo root object.');

data.expo.version = newVersion;
data.expo.owner = data.expo.owner || expectedOwner;
data.expo.slug = data.expo.slug || expectedSlug;
data.expo.ios = data.expo.ios || {};
data.expo.ios.buildNumber = String(newBuild);
data.expo.android = data.expo.android || {};
data.expo.android.versionCode = newBuild;
data.expo.extra = data.expo.extra || {};
data.expo.extra.eas = data.expo.extra.eas || {};
if (!data.expo.extra.eas.projectId) {
  data.expo.extra.eas.projectId = expectedProjectId;
}

fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8');
'@
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        & $script:NodeExe -e $nodeScript $FilePath $NewVersion $NewBuildNumber $ExpoProjectOwner $ExpoProjectSlug $ExpoProjectId
        $nodeExit = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevEap
    }
    if ($nodeExit -ne 0) {
        throw "Failed to update $FilePath with version $NewVersion and build number $NewBuildNumber."
    }
    Write-Host "  Synced version $NewVersion (android.versionCode=$NewBuildNumber, ios.buildNumber='$NewBuildNumber') -> $FilePath" -ForegroundColor DarkCyan
}

function Update-FallbackVersionInSource {
    param(
        [string]$FilePath,
        [string]$NewVersion,
        [string]$Pattern,
        [string]$Replacement
    )
    if (-not (Test-Path -LiteralPath $FilePath)) {
        return
    }
    $original = [System.IO.File]::ReadAllText($FilePath, $script:Utf8NoBom)
    $updated = [regex]::Replace($original, $Pattern, $Replacement)
    if ($updated -ne $original) {
        [System.IO.File]::WriteAllText($FilePath, $updated, $script:Utf8NoBom)
        Write-Host "  Synced fallback version $NewVersion -> $FilePath" -ForegroundColor DarkCyan
    }
}

function Update-DocVersions {
    param([string]$NewVersion)
    $docTargets = New-Object System.Collections.Generic.List[string]
    foreach ($rootDoc in @("README.md", "TEAMMATE_SETUP_GUIDE.md")) {
        $full = Join-Path $SourceDir $rootDoc
        if (Test-Path -LiteralPath $full) { $docTargets.Add($full) }
    }
    $docsDir = Join-Path $SourceDir "docs"
    if (Test-Path -LiteralPath $docsDir) {
        Get-ChildItem -LiteralPath $docsDir -Filter "*.md" -File | ForEach-Object { $docTargets.Add($_.FullName) }
    }

    foreach ($docPath in $docTargets) {
        $text = [System.IO.File]::ReadAllText($docPath, $script:Utf8NoBom)
        $next = [regex]::Replace($text, '(\*\*Document Version:\*\*\s*)\d{1,3}\.\d{1,3}\.\d{1,3}', "`${1}$NewVersion")
        if ($next -ne $text) {
            [System.IO.File]::WriteAllText($docPath, $next, $script:Utf8NoBom)
        }
    }
    Write-Host "  Synced markdown document version headers -> $NewVersion" -ForegroundColor DarkCyan
}

function Sync-AllProjectVersions {
    param(
        [string]$TargetVersion,
        [int]$TargetBuildNumber
    )
    [System.IO.File]::WriteAllText($VersionFilePath, "$TargetVersion`n", $script:Utf8NoBom)
    Write-Host "  Synced version $TargetVersion -> $VersionFilePath" -ForegroundColor DarkCyan

    Update-JsonRootVersion -FilePath (Join-Path $SourceDir "web\package.json") -NewVersion $TargetVersion -MaxOccurrences 1
    Update-JsonRootVersion -FilePath (Join-Path $SourceDir "web\package-lock.json") -NewVersion $TargetVersion -MaxOccurrences 2
    Update-JsonRootVersion -FilePath (Join-Path $SourceDir "mobile\package.json") -NewVersion $TargetVersion -MaxOccurrences 1
    Update-JsonRootVersion -FilePath (Join-Path $SourceDir "mobile\package-lock.json") -NewVersion $TargetVersion -MaxOccurrences 2
    Update-MobileAppJsonVersion -FilePath (Join-Path $SourceDir "mobile\app.json") -NewVersion $TargetVersion -NewBuildNumber $TargetBuildNumber

    Update-FallbackVersionInSource `
        -FilePath (Join-Path $SourceDir "web\src\components\help\aboutContent.ts") `
        -NewVersion $TargetVersion `
        -Pattern "return '\d{1,3}\.\d{1,3}\.\d{1,3}';" `
        -Replacement "return '$TargetVersion';"

    Update-FallbackVersionInSource `
        -FilePath (Join-Path $SourceDir "mobile\src\components\help\AboutFeedbackModal.tsx") `
        -NewVersion $TargetVersion `
        -Pattern ": '\d{1,3}\.\d{1,3}\.\d{1,3}';" `
        -Replacement ": '$TargetVersion';"

    Update-DocVersions -NewVersion $TargetVersion
}

function Assert-SyncedProjectVersions {
    param(
        [string]$ExpectedVersion,
        [int]$ExpectedBuildNumber
    )
    $verFile = ([System.IO.File]::ReadAllText($VersionFilePath, $script:Utf8NoBom)).Trim()
    $webPkg = (Get-Content -LiteralPath (Join-Path $SourceDir "web\package.json") -Raw | ConvertFrom-Json).version
    $mobPkg = (Get-Content -LiteralPath (Join-Path $SourceDir "mobile\package.json") -Raw | ConvertFrom-Json).version
    $mobApp = (Get-Content -LiteralPath (Join-Path $SourceDir "mobile\app.json") -Raw | ConvertFrom-Json).expo

    $errors = @()
    if ($verFile -ne $ExpectedVersion) { $errors += "VERSION=$verFile (expected $ExpectedVersion)" }
    if ($webPkg -ne $ExpectedVersion) { $errors += "web/package.json=$webPkg (expected $ExpectedVersion)" }
    if ($mobPkg -ne $ExpectedVersion) { $errors += "mobile/package.json=$mobPkg (expected $ExpectedVersion)" }
    if ($mobApp.version -ne $ExpectedVersion) { $errors += "mobile/app.json version=$($mobApp.version) (expected $ExpectedVersion)" }
    if ([int]$mobApp.android.versionCode -ne $ExpectedBuildNumber) { $errors += "android.versionCode=$($mobApp.android.versionCode) (expected $ExpectedBuildNumber)" }
    if ([string]$mobApp.ios.buildNumber -ne [string]$ExpectedBuildNumber) { $errors += "ios.buildNumber=$($mobApp.ios.buildNumber) (expected $ExpectedBuildNumber)" }
    if ($mobApp.owner -ne $ExpoProjectOwner) { $errors += "mobile/app.json owner=$($mobApp.owner) (expected $ExpoProjectOwner)" }
    if ($mobApp.slug -ne $ExpoProjectSlug) { $errors += "mobile/app.json slug=$($mobApp.slug) (expected $ExpoProjectSlug)" }
    if ($mobApp.extra.eas.projectId -ne $ExpoProjectId) { $errors += "mobile/app.json projectId=$($mobApp.extra.eas.projectId) (expected $ExpoProjectId)" }

    if ($errors.Count -gt 0) {
        throw "Version verification failed: $($errors -join '; ')"
    }
    Write-Host "  [OK] All manifests, native build numbers, and Expo link verified at v$ExpectedVersion (build $ExpectedBuildNumber)." -ForegroundColor Green
}

# ==============================================================================
# STAGE 1: PRE-FLIGHT TOOL CHECKS, VERSION CALCULATION & SYNC
# ==============================================================================

Set-Location $SourceDir

Write-Host "========================================================================" -ForegroundColor Cyan
Write-Host " AttendSure 3-in-1 Release Manager (Push + Sync + Cross-OS Build)" -ForegroundColor Cyan
Write-Host "========================================================================" -ForegroundColor Cyan

Write-Host "`n--- Stage 1: Checking Required Tools & Calculating Release Version ---" -ForegroundColor Cyan

$script:GitExe = Resolve-ToolPath -CommandName "git"
$script:NodeExe = Resolve-ToolPath -CommandName "node"
$script:NpmExe = Resolve-ToolPath -CommandName "npm"
$script:PythonExe = Resolve-ToolPath -CommandName "python" -FallbackPaths @(
    (Join-Path $SourceDir "backend\venv\Scripts\python.exe")
)
$script:BackendPythonExe = Join-Path $SourceDir "backend\venv\Scripts\python.exe"
if (-not (Test-Path -LiteralPath $script:BackendPythonExe)) {
    $script:BackendPythonExe = $script:PythonExe
}
$script:GhExe = Resolve-ToolPath -CommandName "gh" -FallbackPaths @(
    "C:\Program Files\GitHub CLI\gh.exe",
    (Join-Path $env:LOCALAPPDATA "Programs\GitHub CLI\bin\gh.exe")
)
$script:EasExe = Resolve-ToolPath -CommandName "eas"

$missingRequired = @()
if (-not $script:GitExe) { $missingRequired += "git" }
if (-not $script:NodeExe) { $missingRequired += "node" }
if (-not $script:NpmExe) { $missingRequired += "npm" }
if (-not $script:BackendPythonExe) { $missingRequired += "python" }
if ($missingRequired.Count -gt 0) {
    throw "Missing required tool(s): $($missingRequired -join ', '). Please install them before releasing."
}

Write-Host "  git    : $($script:GitExe)" -ForegroundColor Gray
Write-Host "  node   : $($script:NodeExe)" -ForegroundColor Gray
Write-Host "  npm    : $($script:NpmExe)" -ForegroundColor Gray
Write-Host "  python : $($script:BackendPythonExe)" -ForegroundColor Gray
Write-Host "  gh     : $(if ($script:GhExe) { $script:GhExe } else { 'not found (optional for tag push)' })" -ForegroundColor Gray
Write-Host "  eas    : $(if ($script:EasExe) { $script:EasExe } else { 'not found (required for Expo EAS mobile builds)' })" -ForegroundColor Gray

if (-not $SkipBuild -and $MobileBuild -ne "none" -and -not $script:EasExe) {
    throw "Expo EAS CLI ('eas') is required to trigger Mobile builds. Install it with 'npm install -g eas-cli' or pass -SkipBuild."
}

$CurrentVersion = Read-CurrentProjectVersion
$CurrentBuildNum = Read-CurrentMobileBuildNumber

if (-not [string]::IsNullOrWhiteSpace($SetVersion) -and $NoBump) {
    throw "Please choose either -SetVersion or -NoBump, not both at the same time."
}

if (-not [string]::IsNullOrWhiteSpace($SetVersion)) {
    $TargetVersion = (Convert-VersionToParts -RawVersion $SetVersion).Version
    if ($TargetVersion -eq "1.0.0") {
        $TargetBuildNum = 1
    } elseif ($TargetVersion -eq $CurrentVersion) {
        $TargetBuildNum = $CurrentBuildNum
    } else {
        $TargetBuildNum = $CurrentBuildNum + 1
    }
    $BumpMode = "Explicit (-SetVersion)"
} elseif ($NoBump) {
    $TargetVersion = $CurrentVersion
    $TargetBuildNum = $CurrentBuildNum
    $BumpMode = "No Bump (-NoBump)"
} else {
    $TargetVersion = Step-SemanticVersion -CurrentVersion $CurrentVersion
    $TargetBuildNum = $CurrentBuildNum + 1
    $BumpMode = "Auto-Increment (+0.0.1)"
}

$TargetTag = "v$TargetVersion"
$EffectiveMessage = if ([string]::IsNullOrWhiteSpace($Message)) {
    "Release $TargetTag"
} elseif ($Message -match [regex]::Escape($TargetTag)) {
    $Message.Trim()
} else {
    "$TargetTag - $($Message.Trim())"
}

$SnapshotDir = Join-Path $VersionBaseDir $TargetTag
$GitHubReleaseUrl = "https://github.com/$GitHubRepoSlug/releases/tag/$TargetTag"
$GitHubActionsUrl = "https://github.com/$GitHubRepoSlug/actions/workflows/build-installers.yml"

Write-Host ""
Write-Host "  Current Version   : $CurrentVersion (mobile build $CurrentBuildNum)" -ForegroundColor White
Write-Host "  Target Version    : $TargetVersion (tag: $TargetTag, mobile build $TargetBuildNum)" -ForegroundColor Green
Write-Host "  Version Mode      : $BumpMode (ceiling: $($script:MAX_VERSION))" -ForegroundColor White
Write-Host "  Commit Message    : $EffectiveMessage" -ForegroundColor White
Write-Host "  GitHub Remote     : $RemoteUrl" -ForegroundColor White
Write-Host "  Expo EAS Project  : @$ExpoProjectOwner/$ExpoProjectSlug ($ExpoProjectId)" -ForegroundColor White
Write-Host "  Backup Snapshot   : $SnapshotDir" -ForegroundColor White

if ($DryRun) {
    Write-Host "`n[DRY RUN] Preview only -- zero files, Git refs, backups, or cloud builds were modified." -ForegroundColor Yellow
    Write-Host "  Files that would be synced to $TargetVersion (build $TargetBuildNum):" -ForegroundColor Cyan
    Write-Host "    - VERSION" -ForegroundColor Gray
    Write-Host "    - web/package.json & web/package-lock.json" -ForegroundColor Gray
    Write-Host "    - mobile/package.json & mobile/package-lock.json" -ForegroundColor Gray
    Write-Host "    - mobile/app.json (version=$TargetVersion, android.versionCode=$TargetBuildNum, ios.buildNumber='$TargetBuildNum')" -ForegroundColor Gray
    Write-Host "    - web/src/components/help/aboutContent.ts & mobile/src/components/help/AboutFeedbackModal.tsx" -ForegroundColor Gray
    Write-Host "    - README.md, TEAMMATE_SETUP_GUIDE.md, docs/*.md" -ForegroundColor Gray
    Write-Host "  Git actions that would run:" -ForegroundColor Cyan
    Write-Host "    - git add -A && git commit -m `"$EffectiveMessage`"" -ForegroundColor Gray
    Write-Host "    - git push -u origin main" -ForegroundColor Gray
    Write-Host "    - git tag -a $TargetTag -m `"$EffectiveMessage`" && git push origin refs/tags/$TargetTag" -ForegroundColor Gray
    Write-Host "  Build pipelines that would trigger:" -ForegroundColor Cyan
    Write-Host "    - GitHub Actions Cross-OS Desktop (Windows, macOS, Linux) + Android (.apk/.aab): $GitHubActionsUrl" -ForegroundColor Gray
    if (-not $SkipBuild -and $MobileBuild -ne "none") {
        if ($MobileBuild -in @("all", "android")) {
            Write-Host "    - Expo EAS Android ($AndroidProfile): eas build --platform android --profile $AndroidProfile --non-interactive --no-wait" -ForegroundColor Gray
        }
        if ($MobileBuild -in @("all", "ios")) {
            Write-Host "    - Expo EAS iOS ($IosProfile): eas build --platform ios --profile $IosProfile --non-interactive --no-wait" -ForegroundColor Gray
        }
    }
    Write-Host "  Release links after publish:" -ForegroundColor Cyan
    Write-Host "    - GitHub Release : $GitHubReleaseUrl" -ForegroundColor Gray
    Write-Host "    - Expo EAS Builds: $ExpoBuildsUrl" -ForegroundColor Gray
    exit 0
}

Write-Host "`n--- Syncing Version $TargetVersion Across All Platforms ---" -ForegroundColor Cyan
Sync-AllProjectVersions -TargetVersion $TargetVersion -TargetBuildNumber $TargetBuildNum
Assert-SyncedProjectVersions -ExpectedVersion $TargetVersion -ExpectedBuildNumber $TargetBuildNum

if (-not $SkipTests) {
    Write-Host "`n--- Running Pre-Flight Verification Suite ---" -ForegroundColor Cyan

    Write-Host "  [1/5] Backend Django check & strict deploy check..." -ForegroundColor White
    Invoke-CheckedCommand -Executable $script:BackendPythonExe -Arguments @("backend\manage.py", "check") -Description "Django system check"
    $prevStrict = $env:ENABLE_HTTPS_STRICT
    $prevRedis = $env:USE_REDIS_CACHE
    try {
        $env:ENABLE_HTTPS_STRICT = "True"
        $env:USE_REDIS_CACHE = "True"
        Invoke-CheckedCommand -Executable $script:BackendPythonExe -Arguments @("backend\manage.py", "check", "--deploy") -Description "Django strict deploy check"
    } finally {
        $env:ENABLE_HTTPS_STRICT = $prevStrict
        $env:USE_REDIS_CACHE = $prevRedis
    }

    Write-Host "  [2/5] Backend automated test suite..." -ForegroundColor White
    Invoke-CheckedCommand -Executable $script:BackendPythonExe -Arguments @(
        "backend\manage.py", "test",
        "apps.accounts", "apps.attendance", "apps.campus", "apps.school", "apps.reports", "apps.students"
    ) -Description "Django full test suite"

    Write-Host "  [3/5] Master codebase & RBAC audit (scripts/audit_codebase.py)..." -ForegroundColor White
    Invoke-CheckedCommand -Executable $script:BackendPythonExe -Arguments @("scripts\audit_codebase.py") -Description "AttendSure master codebase audit"

    Write-Host "  [4/5] Web & Desktop TypeScript + production Vite build..." -ForegroundColor White
    Invoke-CheckedCommand -Executable $script:NpmExe -Arguments @("run", "build") -WorkingDirectory (Join-Path $SourceDir "web") -Description "Web/Desktop production build"

    Write-Host "  [5/5] Mobile TypeScript check..." -ForegroundColor White
    Invoke-CheckedCommand -Executable "npx" -Arguments @("tsc", "--noEmit") -WorkingDirectory (Join-Path $SourceDir "mobile") -Description "Mobile TypeScript check"

    Write-Host "  [OK] All pre-flight checks passed with zero errors." -ForegroundColor Green
} else {
    Write-Host "  [SKIP] Pre-flight tests skipped via -SkipTests." -ForegroundColor Yellow
}

# ==============================================================================
# STAGE 2: GIT COMMIT, PUSH & ANNOTATED RELEASE TAG (vX.Y.Z)
# ==============================================================================

Write-Host "`n--- Stage 2: Committing, Pushing main & Publishing Tag $TargetTag ---" -ForegroundColor Cyan

$existingRemote = Invoke-NativeAllowStderr { & $script:GitExe remote get-url origin 2>$null }
if ($LASTEXITCODE -ne 0 -or -not $existingRemote) {
    Invoke-CheckedCommand -Executable $script:GitExe -Arguments @("remote", "add", "origin", $RemoteUrl) -Description "Add origin remote"
} elseif ($existingRemote.Trim() -ne $RemoteUrl) {
    Write-Host "  Updating origin remote URL -> $RemoteUrl" -ForegroundColor Yellow
    Invoke-CheckedCommand -Executable $script:GitExe -Arguments @("remote", "set-url", "origin", $RemoteUrl) -Description "Update origin remote"
}

$currentBranch = Invoke-NativeAllowStderr { & $script:GitExe rev-parse --abbrev-ref HEAD 2>$null }
if ($LASTEXITCODE -ne 0 -or -not $currentBranch) {
    Invoke-CheckedCommand -Executable $script:GitExe -Arguments @("checkout", "-b", "main") -Description "Create main branch"
} elseif ($currentBranch.Trim() -ne "main") {
    Invoke-CheckedCommand -Executable $script:GitExe -Arguments @("checkout", "main") -Description "Switch to main branch"
}

Invoke-NativeAllowStderr { & $script:GitExe fetch origin --tags --prune 2>$null | Out-Null }

$existingLocalTag = Invoke-NativeAllowStderr { & $script:GitExe tag -l $TargetTag }
$existingRemoteTag = Invoke-NativeAllowStderr { & $script:GitExe ls-remote --tags origin "refs/tags/$TargetTag" }
if (($existingLocalTag -and $existingLocalTag.Trim() -eq $TargetTag) -or ($existingRemoteTag -and $existingRemoteTag.Trim())) {
    if ($NoBump) {
        Write-Host "  Tag $TargetTag already exists (-NoBump mode): pushing main commits without recreating tag." -ForegroundColor Yellow
        $ShouldCreateTag = $false
    } else {
        throw "Release tag '$TargetTag' already exists on Git. Run without -SetVersion to auto-increment to the next patch version."
    }
} else {
    $ShouldCreateTag = $true
}

Invoke-CheckedCommand -Executable $script:GitExe -Arguments @("add", "-A") -Description "Stage workspace changes"
$porcelain = Invoke-NativeAllowStderr { & $script:GitExe status --porcelain }
if ($porcelain) {
    Invoke-CheckedCommand -Executable $script:GitExe -Arguments @("commit", "-m", $EffectiveMessage) -Description "Commit release changes"
} else {
    Write-Host "  Working tree already clean; proceeding to push & tag." -ForegroundColor Yellow
}

Invoke-CheckedCommand -Executable $script:GitExe -Arguments @("push", "-u", "origin", "main") -Description "Push main branch to GitHub"

if ($ShouldCreateTag) {
    Invoke-CheckedCommand -Executable $script:GitExe -Arguments @("tag", "-a", $TargetTag, "-m", $EffectiveMessage) -Description "Create annotated tag $TargetTag"
    Invoke-CheckedCommand -Executable $script:GitExe -Arguments @("push", "origin", "refs/tags/$TargetTag") -Description "Push tag $TargetTag to GitHub"
    Write-Host "  [OK] Pushed clean release tag $TargetTag to $RemoteUrl" -ForegroundColor Green
}

Write-Host "`n--- Syncing Clean Local Source Snapshot to $SnapshotDir ---" -ForegroundColor Cyan
New-Item -ItemType Directory -Path $SnapshotDir -Force | Out-Null
$SnapshotExit = 0
Invoke-NativeAllowStderr {
    & robocopy "$SourceDir" "$SnapshotDir" /E /COPY:DAT /DCOPY:T /R:2 /W:1 /MT:16 `
        /XD "node_modules" "venv" ".venv" "venv.bak" "venv_old_backup" "__pycache__" ".expo" "dist" "release" "_legacy_backup" "_archived_legacy" `
        /NP /NFL /NDL | Out-Null
    $script:SnapshotExit = $LASTEXITCODE
}
if ($script:SnapshotExit -ge 8) {
    throw "Robocopy local source snapshot failed with exit code $($script:SnapshotExit)."
}
Write-Host "  [OK] Clean source snapshot saved to $SnapshotDir" -ForegroundColor Green

# ==============================================================================
# STAGE 3: CROSS-OS INSTALLABLE BUILDS (DESKTOP ALL OSES + MOBILE VIA EXPO EAS)
# ==============================================================================

Write-Host "`n--- Stage 3: Cross-OS Desktop & Mobile Builds ($TargetTag) ---" -ForegroundColor Cyan

if ($ShouldCreateTag) {
    Write-Host "  [OK] GitHub Actions Cross-OS Desktop (Windows, macOS, Linux) & Android (.apk/.aab) pipeline triggered by tag $TargetTag." -ForegroundColor Green
}

$TriggeredEasBuilds = @()
if ($SkipBuild -or $MobileBuild -eq "none") {
    Write-Host "  [SKIP] Expo EAS Mobile cloud builds skipped." -ForegroundColor Yellow
} else {
    $MobileDir = Join-Path $SourceDir "mobile"
    Push-Location $MobileDir
    try {
        $easUser = Invoke-NativeAllowStderr { & $script:EasExe whoami 2>$null | Select-Object -Last 1 }
        if ($LASTEXITCODE -ne 0 -or -not $easUser) {
            throw "Not signed in to Expo EAS CLI. Run 'eas login' as $ExpoProjectOwner and retry."
        }
        Write-Host "  Expo EAS signed in as: $($easUser.Trim()) (project: @$ExpoProjectOwner/$ExpoProjectSlug)" -ForegroundColor Gray

        if ($MobileBuild -in @("all", "android")) {
            Write-Host "  Starting Expo EAS Android build (profile: $AndroidProfile, version: $TargetVersion, versionCode: $TargetBuildNum)..." -ForegroundColor White
            Invoke-CheckedCommand -Executable $script:EasExe -Arguments @("build", "--platform", "android", "--profile", $AndroidProfile, "--non-interactive", "--no-wait") -WorkingDirectory $MobileDir -Description "Expo EAS Android build ($AndroidProfile)"
            $TriggeredEasBuilds += "Android ($AndroidProfile)"
        }

        if ($MobileBuild -in @("all", "ios")) {
            Write-Host "  Starting Expo EAS iOS build (profile: $IosProfile, version: $TargetVersion, buildNumber: $TargetBuildNum)..." -ForegroundColor White
            Invoke-CheckedCommand -Executable $script:EasExe -Arguments @("build", "--platform", "ios", "--profile", $IosProfile, "--non-interactive", "--no-wait") -WorkingDirectory $MobileDir -Description "Expo EAS iOS build ($IosProfile)"
            $TriggeredEasBuilds += "iOS ($IosProfile)"
        }
    } finally {
        Pop-Location
    }
}

Write-Host ""
Write-Host "========================================================================" -ForegroundColor Green
Write-Host " SUCCESS: AttendSure $TargetTag Published & Cross-OS Builds Triggered!" -ForegroundColor Green
Write-Host "========================================================================" -ForegroundColor Green
Write-Host "  1. GitHub Release (Desktop + Android): $GitHubReleaseUrl" -ForegroundColor Cyan
Write-Host "  2. GitHub Actions Cross-OS Progress  : $GitHubActionsUrl" -ForegroundColor Cyan
Write-Host "  3. Expo EAS Mobile Builds            : $ExpoBuildsUrl" -ForegroundColor Cyan
Write-Host "  4. Local Clean Source Snapshot       : $SnapshotDir" -ForegroundColor Cyan
if ($TriggeredEasBuilds.Count -gt 0) {
    Write-Host "  Triggered Expo EAS Profiles          : $($TriggeredEasBuilds -join ', ')" -ForegroundColor Gray
}
Write-Host ""

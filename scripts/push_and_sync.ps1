# AttendSure Scripts - Push And Sync
# File: D:\AttendSure\scripts\push_and_sync.ps1

param(
    [string]$CommitMessage = "Sync update $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')",
    [string]$RemoteUrl = "https://github.com/domoramsy1/AttendSure.git",
    [switch]$DryRunTag
)

$ErrorActionPreference = "Continue"
$SourceDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$VersionBaseDir = "D:\ATTENDSURE SYSTEM\VERSION"

# Semantic tag bounds: start at 1.0.0, increment by +0.0.1 with base-1000 rollover, max 999.999.999
$script:START_TAG = "1.0.0"
$script:MAX_TAG_RANK = 999999999L

function Convert-TagToRank {
    param([string]$Tag)
    if ($Tag -and $Tag.Trim() -match '^(\d{1,3})\.(\d{1,3})\.(\d{1,3})$') {
        $major = [int]$Matches[1]
        $minor = [int]$Matches[2]
        $patch = [int]$Matches[3]
        if ($major -le 999 -and $minor -le 999 -and $patch -le 999) {
            return ([long]$major * 1000000L) + ([long]$minor * 1000L) + [long]$patch
        }
    }
    return -1L
}

function Convert-RankToTag {
    param([long]$Rank)
    if ($Rank -lt 0L -or $Rank -gt $script:MAX_TAG_RANK) {
        throw "Maximum version tag 999.999.999 reached. Cannot increment further."
    }
    $major = [int][math]::Floor($Rank / 1000000L)
    $rem = $Rank % 1000000L
    $minor = [int][math]::Floor($rem / 1000L)
    $patch = [int]($rem % 1000L)
    return "$major.$minor.$patch"
}

function Get-NextSemanticTag {
    param([string[]]$ExistingTags)
    $maxRank = -1L
    foreach ($raw in $ExistingTags) {
        $rank = Convert-TagToRank -Tag $raw
        if ($rank -gt $maxRank) {
            $maxRank = $rank
        }
    }
    if ($maxRank -lt 0L) {
        return $script:START_TAG
    }
    $nextRank = $maxRank + 1L
    if ($nextRank -gt $script:MAX_TAG_RANK) {
        throw "Maximum version tag 999.999.999 reached. Cannot increment further."
    }
    return Convert-RankToTag -Rank $nextRank
}

function Invoke-GitChecked {
    param([string[]]$GitArgs)
    & git @GitArgs
    if ($LASTEXITCODE -ne 0) {
        throw "Git command failed (exit $LASTEXITCODE): git $($GitArgs -join ' ')"
    }
}

Set-Location $SourceDir

if ($DryRunTag) {
    $allTags = @(git tag -l 2>$null)
    $previewTag = Get-NextSemanticTag -ExistingTags $allTags
    Write-Host "Next version tag would be: $previewTag (range 1.0.0 .. 999.999.999)" -ForegroundColor Cyan
    exit 0
}

Write-Host "--- Step 1: Verifying GitHub remote ($RemoteUrl) and syncing main ---" -ForegroundColor Cyan
$existingRemote = (git remote get-url origin 2>$null)
if ($LASTEXITCODE -ne 0 -or -not $existingRemote) {
    Invoke-GitChecked @("remote", "add", "origin", $RemoteUrl)
} elseif ($existingRemote.Trim() -ne $RemoteUrl) {
    Write-Host "Updating origin remote URL from $($existingRemote.Trim()) to $RemoteUrl" -ForegroundColor Yellow
    Invoke-GitChecked @("remote", "set-url", "origin", $RemoteUrl)
}

$CurrentBranch = (git rev-parse --abbrev-ref HEAD 2>$null)
if ($LASTEXITCODE -ne 0 -or -not $CurrentBranch) {
    Invoke-GitChecked @("checkout", "-b", "main")
} elseif ($CurrentBranch.Trim() -ne "main") {
    Invoke-GitChecked @("checkout", "main")
}

Invoke-GitChecked @("add", "-A")
$porcelain = git status --porcelain
if ($porcelain) {
    Invoke-GitChecked @("commit", "-m", $CommitMessage)
} else {
    Write-Host "Working tree clean. Proceeding to version tag..." -ForegroundColor Yellow
}

Invoke-GitChecked @("push", "-u", "origin", "main")

Write-Host "--- Step 2: Incrementing version tag (1.0.0 .. 999.999.999) ---" -ForegroundColor Cyan
git fetch origin --tags --force 2>$null | Out-Null

$AllTags = @(git tag -l 2>$null)
$NewTag = Get-NextSemanticTag -ExistingTags $AllTags

while ((git tag -l "$NewTag") -eq $NewTag) {
    $currentRank = Convert-TagToRank -Tag $NewTag
    $NewTag = Convert-RankToTag -Rank ($currentRank + 1L)
}

Write-Host "Creating and pushing tag: $NewTag" -ForegroundColor Cyan
Invoke-GitChecked @("tag", "-a", $NewTag, "-m", "Release $NewTag - $CommitMessage")
Invoke-GitChecked @("push", "origin", "refs/tags/$NewTag")

Write-Host "--- Step 3: Saving clean source snapshot to $VersionBaseDir\$NewTag ---" -ForegroundColor Cyan
$TargetVersionDir = Join-Path $VersionBaseDir $NewTag
New-Item -ItemType Directory -Path $TargetVersionDir -Force | Out-Null

robocopy "$SourceDir" "$TargetVersionDir" /E /COPY:DAT /DCOPY:T /R:2 /W:1 /MT:16 `
    /XD "node_modules" "venv" ".venv" "venv.bak" "venv_old_backup" "__pycache__" ".expo" "dist" "release" "_legacy_backup" "_archived_legacy" `
    /NP /NFL /NDL | Out-Null
if ($LASTEXITCODE -ge 8) {
    throw "Robocopy snapshot failed with exit code $LASTEXITCODE."
}

Write-Host "SUCCESS: Pushed $NewTag to $RemoteUrl and backed up source to $TargetVersionDir" -ForegroundColor Green

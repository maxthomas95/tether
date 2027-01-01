# Installs or updates Tether Next from the latest passing build of `next`.
# Needs the GitHub CLI, signed in. Settings live in %APPDATA%\Tether Next and
# are not touched. See docs/NEXT_CHANNEL.md.
$ErrorActionPreference = 'Stop'

$repo = 'maxthomas95/tether'
$name = 'Tether Next'
$target = Join-Path $env:LOCALAPPDATA "Programs\$name"
$exe = Join-Path $target "$name.exe"

if (Get-Process -Name $name -ErrorAction SilentlyContinue) {
  throw "$name is running. Quit it, then run this again."
}

$runs = gh run list --repo $repo --workflow next-build.yml --branch next --status success --limit 1 --json databaseId,headSha,createdAt
if ($LASTEXITCODE -ne 0) { throw 'Could not list the builds. Check that gh is installed and signed in.' }
$run = $runs | ConvertFrom-Json | Select-Object -First 1
if (-not $run) { throw 'There is no passing build of next yet.' }

# Beside the target, so the final swap is a rename on one drive.
$download = "$target.download"
$previous = "$target.previous"
foreach ($path in $download, $previous) {
  if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force }
}

Write-Host "Downloading $($run.headSha.Substring(0, 7)), built $($run.createdAt)..."
gh run download $run.databaseId --repo $repo --name tether-next-windows --dir $download
if ($LASTEXITCODE -ne 0) { throw 'The download failed. Builds are kept for 30 days; push to next for a new one.' }
if (-not (Test-Path -LiteralPath (Join-Path $download "$name.exe"))) { throw "The build does not contain $name.exe." }

if (Test-Path -LiteralPath $target) { Rename-Item -LiteralPath $target -NewName (Split-Path $previous -Leaf) }
try {
  Rename-Item -LiteralPath $download -NewName (Split-Path $target -Leaf)
} catch {
  if (Test-Path -LiteralPath $previous) { Rename-Item -LiteralPath $previous -NewName (Split-Path $target -Leaf) }
  throw
}
if (Test-Path -LiteralPath $previous) { Remove-Item -LiteralPath $previous -Recurse -Force }

Write-Host "Installed to $target"
Start-Process -FilePath $exe

# Only GitHub-hosted disposable Windows VMs. Never run an installer in the
# runner's own account, even when it is already an administrator.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
    throw 'Installer trials require a disposable GitHub-hosted Windows runner.'
}
$version = (Get-Content -LiteralPath package.json -Raw | ConvertFrom-Json).version
$stage = Join-Path $env:PUBLIC ('TetherTrials-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage, "$stage\scripts\fixtures", "$stage\node_modules" | Out-Null
Copy-Item -LiteralPath "out\make\inno\Tether-$version-Setup.exe" -Destination "$stage\Setup.exe"
Expand-Archive -LiteralPath "out\make\zip\win32\x64\tether-win32-x64-$version.zip" -DestinationPath "$stage\portable"
Copy-Item -LiteralPath (Get-Command node.exe).Source -Destination "$stage\node.exe"
Copy-Item -LiteralPath 'node_modules\playwright-core' -Destination "$stage\node_modules" -Recurse
Copy-Item -LiteralPath 'scripts\installer-trial.ps1','scripts\installer-profile.mjs','scripts\smoke-windows.mjs' -Destination "$stage\scripts"
Copy-Item -LiteralPath 'scripts\fixtures\terminal-smoke.cjs' -Destination "$stage\scripts\fixtures"
$releases = Get-Content -LiteralPath installer\releases.json -Raw | ConvertFrom-Json
foreach ($tag in @('v0.7.0','v0.8.1-beta.2')) {
    $legacy = ($tag -split '-')[0].Substring(1)
    $name = "Tether-$legacy-Setup.exe"
    $file = Join-Path $stage $name
    Invoke-WebRequest -Uri "https://github.com/maxthomas95/tether/releases/download/$tag/$name" -OutFile $file
    if ((Get-FileHash -LiteralPath $file).Hash -ne $releases.$tag) { throw "Wrong installer digest for $tag" }
    $account = 'TetherCI' + [guid]::NewGuid().ToString('N').Substring(0,8)
    $password = ConvertTo-SecureString ('Aa1!' + [guid]::NewGuid().ToString('N')) -AsPlainText -Force
    $user = New-LocalUser -Name $account -Password $password
    Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $user
    $credential = [pscredential]::new("$env:COMPUTERNAME\$account", $password)
    $logs = Join-Path $stage $account
    New-Item -ItemType Directory -Path $logs | Out-Null
    icacls.exe $logs /grant "${account}:(OI)(CI)M" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Cannot create test log directory' }
    Copy-Item -LiteralPath "$stage\scripts" -Destination $logs -Recurse
    $driveTest = Join-Path $env:RUNNER_TEMP $account
    New-Item -ItemType Directory -Path $driveTest | Out-Null
    icacls.exe $driveTest /grant "${account}:(OI)(CI)M" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Cannot create trial destination' }
    $arguments = @('-NoProfile','-NonInteractive','-File',"$stage\scripts\installer-trial.ps1",$legacy,$account,$driveTest)
    # Windows caches shell paths before the first line of a script runs. Give
    # the new process its own profile environment even during PowerShell startup.
    $homePath = Join-Path (Split-Path -Parent $env:PUBLIC) $account
    $trialEnv = @{
        PSModulePath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\Modules"
        USERNAME = $account
        USERPROFILE = $homePath
        HOME = $homePath
        HOMEPATH = $homePath.Substring(2)
        HOMEDRIVE = $homePath.Substring(0,2)
        APPDATA = "$homePath\AppData\Roaming"
        LOCALAPPDATA = "$homePath\AppData\Local"
        TEMP = "$homePath\AppData\Local\Temp"
        TMP = "$homePath\AppData\Local\Temp"
    }
    $trial = Start-Process -FilePath "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -WindowStyle Hidden -Credential $credential -Environment $trialEnv -LoadUserProfile -WorkingDirectory $stage -ArgumentList $arguments -PassThru
    while (-not $trial.WaitForExit(30000)) {
        if (Test-Path -LiteralPath "$logs\trial.log") { Get-Content -LiteralPath "$logs\trial.log" -Tail 3 }
        Get-ChildItem -LiteralPath $logs -Filter '*.txt' | Sort-Object LastWriteTime -Descending |
            Select-Object -First 1 | ForEach-Object { Get-Content -LiteralPath $_.FullName -Tail 2 }
    }
    if (Test-Path -LiteralPath "$logs\trial.log") { Get-Content -LiteralPath "$logs\trial.log" -Tail 60 }
    if ($trial.ExitCode -ne 0) {
        if (Test-Path -LiteralPath "$logs\out\smoke-windows") {
            Copy-Item -LiteralPath "$logs\out\smoke-windows" -Destination out -Recurse -Force
        }
        Get-ChildItem -LiteralPath $logs -Filter '*.txt' | Sort-Object LastWriteTime -Descending | Select-Object -First 1 | ForEach-Object { Get-Content -LiteralPath $_.FullName -Tail 24 }
        throw "Windows trial failed for $tag with exit $($trial.ExitCode)"
    }
}

param([string] $Legacy, [string] $Account, [string] $DriveTest)
$ErrorActionPreference = 'Stop'
if ($Account -notmatch '^TetherCI[0-9a-f]{8}$' -or [Environment]::UserName -ne $Account) {
    throw 'Only run in a new installer trial account.'
}
$stage = Split-Path -Parent $PSScriptRoot
$logs = Join-Path $stage $Account
Start-Transcript -Path "$logs\trial.log" | Out-Null
# Verify the loaded profile against the actual Windows logon SID.
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$profilePath = (Get-ItemProperty -LiteralPath "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$sid").ProfileImagePath
if ((Split-Path -Leaf $profilePath) -ne $Account -or $profilePath -ne $env:USERPROFILE) { throw 'Unexpected trial profile' }
New-Item -ItemType Directory -Path $env:TEMP, $env:APPDATA -Force | Out-Null
# These accounts have never started Explorer. Materialize the known folders
# the first interactive logon would normally create.
$local = [Environment]::GetFolderPath('LocalApplicationData', 'Create')
$roaming = [Environment]::GetFolderPath('ApplicationData', 'Create')
if ($local -ne $env:LOCALAPPDATA -or $roaming -ne $env:APPDATA -or $local -notlike "*\$Account\*") {
    throw "Refusing to use mismatched Windows folders $local and $roaming for $profilePath"
}
$oldRoot = Join-Path $local tether
$userData = Join-Path $roaming Tether
$desktop = Join-Path ([Environment]::GetFolderPath('DesktopDirectory', 'Create')) 'Tether.lnk'
$start = Join-Path ([Environment]::GetFolderPath('Programs', 'Create')) 'Tether.lnk'
$keys = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'
$setup = Join-Path $stage 'Setup.exe'
$dest = Join-Path $local 'Programs\Tether'
$node = Join-Path $stage 'node.exe'
$flags = @('/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART','/SP-')
function Invoke-TrialNode {
    # Preserve native stderr in the transcript and check exit codes explicitly.
    $ErrorActionPreference = 'Continue'
    & $node @args 2>&1 | ForEach-Object { Write-Output "$_" }
    if ($LASTEXITCODE -ne 0) { throw "Trial script exited with $LASTEXITCODE" }
}
function Get-ProfileHash {
    $hash = [Security.Cryptography.SHA256]::Create()
    try { [Convert]::ToBase64String($hash.ComputeHash([IO.File]::ReadAllBytes("$userData\data.json"))) }
    finally { $hash.Dispose() }
}
$script:step = 0
function Invoke-SetupTrial([string] $File, [string[]] $Params, [int] $Expected = 0) {
    $script:step++
    $log = "$logs\setup-$script:step.txt"
    $process = Start-Process -FilePath $File -WindowStyle Hidden -ArgumentList ($flags + $Params + "/LOG=$log") -Wait -PassThru
    Write-Output "Trial $script:step returned $($process.ExitCode)"
    if (($Expected -lt 0 -and $process.ExitCode -eq 0) -or ($Expected -ge 0 -and $process.ExitCode -ne $Expected)) {
        if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log -Tail 30 }
        throw "Unexpected setup exit code $($process.ExitCode)"
    }
}
# Inspect only the Inno wizard spawned by this test. No global keystrokes.
function Test-MigrationWizard {
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    $loader = Start-Process -FilePath $setup -WindowStyle Hidden -ArgumentList '/SP-' -PassThru
    $root = [System.Windows.Automation.AutomationElement]::RootElement
    $until = (Get-Date).AddSeconds(45)
    $cancelled = $false
    while ((Get-Date) -lt $until -and -not $loader.HasExited) {
        Start-Sleep -Milliseconds 250
        if (-not $wizard) {
            $wizard = Get-CimInstance Win32_Process -Filter "ParentProcessId = $($loader.Id) AND Name LIKE '%.tmp'" | Select-Object -First 1
            if (-not $wizard) { continue }
        }
        $where = [System.Windows.Automation.PropertyCondition]::new(
            [System.Windows.Automation.AutomationElement]::ProcessIdProperty, [int]$wizard.ProcessId)
        $windows = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $where)
        foreach ($window in $windows) {
            if ($window.Current.IsOffscreen) { continue }
            $controls = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
            if (-not $cancelled) {
                if (-not ($controls | Where-Object { $_.Current.Name -like 'Browse*' -and -not $_.Current.IsOffscreen })) { continue }
                Write-Output 'Found the interactive folder picker. Cancelling before install.'
                $cancelled = (Get-Process -Id $wizard.ProcessId).CloseMainWindow()
                break
            }
            $yes = $controls | Where-Object { $_.Current.Name -eq 'Yes' } | Select-Object -First 1
            if ($yes) {
                $yes.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
                if (-not $loader.WaitForExit(15000)) { throw 'The wizard did not close' }
                break
            }
        }
    }
    if (-not $cancelled -or -not $loader.HasExited -or $loader.ExitCode -ne 2) { throw 'Failed to cancel the folder picker' }
    if ((Test-Path -LiteralPath "$keys\Tether.Windows_is1") -or -not (Test-Path -LiteralPath $original) -or
        (Get-ProfileHash) -ne $profileHash) { throw 'Cancellation changed the legacy install' }
}
function Confirm-Install {
    $actual = (Get-ItemProperty -LiteralPath "$keys\Tether.Windows_is1").InstallLocation.TrimEnd('\')
    if ($actual -ne $dest) { throw "Wrong destination $actual" }
    $shell = New-Object -ComObject WScript.Shell
    if ($shell.CreateShortcut($start).TargetPath -ne "$dest\Tether.exe") { throw 'Missing Start link' }
    if ((Test-Path -LiteralPath "$keys\tether") -or (Test-Path -LiteralPath "$oldRoot\Tether.exe")) {
        throw 'Legacy copy still active'
    }
}
if ((Test-Path -LiteralPath $oldRoot) -or (Test-Path -LiteralPath $userData)) { throw 'Expected a clean profile' }
if ($Legacy -eq '0.7.0') {
    Write-Output 'Fresh default, repair, removal and profile isolation'
    Invoke-SetupTrial $setup @('/TASKS=desktopicon')
    Confirm-Install
    if (Test-Path -LiteralPath "$userData\data.json") { throw 'Startup probe initialized the real profile' }
    Invoke-SetupTrial $setup @()
    Confirm-Install
    if (-not (Test-Path -LiteralPath $desktop)) { throw 'Desktop preference lost on repair' }
    Invoke-SetupTrial "$dest\unins000.exe" @()
    if (Test-Path -LiteralPath $start) { throw 'Start shortcut survived uninstall' }
}
Write-Output "Installing original $Legacy release"
$prior = Start-Process -FilePath "$stage\Tether-$Legacy-Setup.exe" -WindowStyle Hidden -ArgumentList '--silent' -Wait -PassThru
if ($prior.ExitCode -ne 0) { throw "Old setup failed $($prior.ExitCode)" }
$original = "$oldRoot\app-$Legacy\Tether.exe"
Invoke-TrialNode "$PSScriptRoot\installer-profile.mjs" $original seed $setup
$profileHash = (Get-ProfileHash)
Set-Content -LiteralPath "$oldRoot\keep-me.txt" -Value 'user-owned'
if ($Legacy -eq '0.8.1') { Test-MigrationWizard }
$custom = $Legacy -ne '0.7.0'
$options = @('/TASKS=desktopicon')
if ($custom) {
    $dest = Join-Path $DriveTest ('Tools & SDKs ' + [char]0x03a9 + '\Tether')
    Write-Output "Custom destination $dest"
    $options = @('/TASKS=""', ('/DIR="' + $dest + '"'))
    Invoke-SetupTrial $setup @("/DIR=$oldRoot\child") -1
    Invoke-SetupTrial $setup @("/DIR=$userData") -1
    $occupied = Join-Path $local 'Occupied'
    New-Item -ItemType Directory -Path $occupied | Out-Null
    Set-Content -LiteralPath "$occupied\keep-me.txt" -Value 'unrelated'
    Invoke-SetupTrial $setup @("/DIR=$occupied") -1
    if ((Get-Content -LiteralPath "$occupied\keep-me.txt") -ne 'unrelated') { throw 'Unrelated folder changed' }
    $link = Join-Path $local 'Alias'
    New-Item -ItemType Junction -Path $link -Target $occupied | Out-Null
    Invoke-SetupTrial $setup @("/DIR=$link\Tether") -1
    if (Test-Path -LiteralPath "$occupied\Tether\Tether.exe") { throw 'Setup followed a junction' }
    $changed = "$oldRoot\app-$Legacy\LICENSE"
    $bytes = [IO.File]::ReadAllBytes($changed)
    Add-Content -LiteralPath $changed -Value 'modified'
    Invoke-SetupTrial $setup $options -1
    [IO.File]::WriteAllBytes($changed, $bytes)
    if (-not (Test-Path -LiteralPath $original)) { throw 'Failed preflight removed original' }
    $locked = [IO.File]::Open($changed,'Open','Read','Read')
    try { Invoke-SetupTrial $setup $options 12 } finally { $locked.Dispose() }
    if (-not (Test-Path -LiteralPath "$dest\Tether.exe")) { throw 'No usable app after cleanup failure' }
}
Invoke-SetupTrial $setup $options
Confirm-Install
if ((Test-Path -LiteralPath $original) -or -not (Test-Path -LiteralPath "$oldRoot\keep-me.txt")) {
    throw 'Legacy cleanup violated file ownership'
}
if ((Get-ProfileHash) -ne $profileHash) { throw 'Setup modified profile' }
if ((Test-Path -LiteralPath $desktop) -eq $custom) { throw 'Unexpected desktop shortcut' }
Invoke-TrialNode "$PSScriptRoot\installer-profile.mjs" "$dest\Tether.exe" verify $setup
Invoke-SetupTrial $setup @()
Confirm-Install
if ((Test-Path -LiteralPath $desktop) -eq $custom) { throw 'Unexpected desktop shortcut after repair' }
if ($custom) {
    Invoke-SetupTrial $setup @("/DIR=$local\Elsewhere") -1
    $current = "$keys\Tether.Windows_is1"
    $version = (Get-ItemProperty -LiteralPath $current).DisplayVersion
    Set-ItemProperty -LiteralPath $current -Name DisplayVersion -Value '99.0.0'
    Set-Content -LiteralPath "$dest\.tether-install" -Encoding ASCII -Value 'Tether Windows setup 99.0.0'
    Invoke-SetupTrial $setup @() -1
    Set-ItemProperty -LiteralPath $current -Name DisplayVersion -Value $version
    Set-Content -LiteralPath "$dest\.tether-install" -Encoding ASCII -Value "Tether Windows setup $version"
    Invoke-TrialNode "$logs\scripts\smoke-windows.mjs" "$dest\Tether.exe"
}
Set-Content -LiteralPath "$dest\keep-me.txt" -Value 'unrelated'
Invoke-SetupTrial "$dest\unins000.exe" @()
if ((Test-Path -LiteralPath "$dest\Tether.exe") -or (Test-Path -LiteralPath "$keys\Tether.Windows_is1") -or
    -not (Test-Path -LiteralPath "$dest\keep-me.txt") -or -not (Test-Path -LiteralPath "$userData\data.json")) {
    throw 'Uninstall failed to preserve only user-owned files and profile'
}
Write-Output "Passed installer trial for $Legacy"
Stop-Transcript | Out-Null

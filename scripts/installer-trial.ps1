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
$pins = Join-Path $roaming 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'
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
function Find-WizardControl($ProcessId, $Name) {
    $filter = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::ProcessIdProperty, [int]$ProcessId)
    $root = [System.Windows.Automation.AutomationElement]::RootElement
    foreach ($window in $root.FindAll([System.Windows.Automation.TreeScope]::Children, $filter)) {
        if ($window.Current.IsOffscreen) { continue }
        $controls = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
        $match = $controls | Where-Object {
            $_.Current.Name -like $Name -and -not $_.Current.IsOffscreen
        } | Select-Object -First 1
        if ($match) { return $match }
    }
}
function Confirm-WizardExit($Button, $ProcessId) {
    # A text label can be the first match. Use its parent button in that case.
    if (-not $Button.Current.NativeWindowHandle) {
        $Button = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($Button)
    }
    if ($Button.Current.ProcessId -ne $ProcessId -or $Button.Current.Name -ne 'Yes') { throw 'Unexpected dialog' }
    # BM_CLICK on the owned confirmation button only.
    [void][Trial.Wizard]::PostMessage([IntPtr]$Button.Current.NativeWindowHandle, 0xF5, [IntPtr]::Zero, [IntPtr]::Zero)
}
function Test-MigrationWizard {
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    # Inno exposes the native Yes button without the UIA Invoke pattern.
    Add-Type -Namespace Trial -Name Wizard -MemberDefinition @'
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        public static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
'@
    $loader = Start-Process -FilePath $setup -WindowStyle Hidden -ArgumentList '/SP-' -PassThru
    $until = (Get-Date).AddSeconds(45)
    $cancelled = $false
    while ((Get-Date) -lt $until -and -not $loader.HasExited) {
        Start-Sleep -Milliseconds 250
        if (-not $wizard) {
            $wizard = Get-CimInstance Win32_Process -Filter "ParentProcessId = $($loader.Id) AND Name LIKE '%.tmp'" | Select-Object -First 1
        }
        if (-not $wizard) { continue }
        if (-not $cancelled) {
            if (-not (Find-WizardControl $wizard.ProcessId 'Browse*')) { continue }
            Write-Output 'Found the interactive folder picker. Cancelling before install.'
            $cancelled = (Get-Process -Id $wizard.ProcessId).CloseMainWindow()
            continue
        }
        $yes = Find-WizardControl $wizard.ProcessId 'Yes'
        if ($yes) {
            Confirm-WizardExit $yes $wizard.ProcessId
            [void]$loader.WaitForExit(15000)
            break
        }
    }
    if (-not $cancelled -or -not $loader.HasExited -or $loader.ExitCode -ne 2) { throw 'Failed to cancel the folder picker' }
}
function Confirm-Install {
    $actual = (Get-ItemProperty -LiteralPath "$keys\Tether.Windows_is1").InstallLocation.TrimEnd('\')
    if ($actual -ne $dest) { throw "Wrong destination $actual" }
    $shell = New-Object -ComObject Shell.Application
    $item = $shell.NameSpace((Split-Path -Parent $start)).ParseName('Tether.lnk')
    if ($item.ExtendedProperty('System.Link.TargetParsingPath') -ne "$dest\Tether.exe") { throw 'Missing Start link' }
    if ((Test-Path -LiteralPath "$keys\tether") -or (Test-Path -LiteralPath "$oldRoot\Tether.exe")) {
        throw 'Legacy copy still active'
    }
}
function New-Pin([string] $Name, [string] $Target) {
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $pins $Name))
    $link.TargetPath = $Target
    $link.Save()
}
# Setup copies the Start shortcut over the pin. Compare bytes only right after
# that run: a later repair recreates the Start shortcut with new metadata.
function Confirm-Pin([string] $Name, [switch] $Copied) {
    $item = (New-Object -ComObject Shell.Application).NameSpace($pins).ParseName($Name)
    if ($item.ExtendedProperty('System.Link.TargetParsingPath') -ne "$dest\Tether.exe" -or ($Copied -and
        (Get-FileHash -LiteralPath (Join-Path $pins $Name)).Hash -ne (Get-FileHash -LiteralPath $start).Hash)) {
        throw "Taskbar pin $Name was not moved to the new copy"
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
Invoke-TrialNode "$PSScriptRoot\installer-profile.mjs" seed $Legacy
$profileHash = (Get-ProfileHash)
Set-Content -LiteralPath "$oldRoot\keep-me.txt" -Value 'user-owned'
# These accounts never ran Explorer. Pin the way Windows does, by copying the
# Start shortcut, and cover a pin of the versioned app folder too.
New-Item -ItemType Directory -Path $pins -Force | Out-Null
if ($Legacy -eq '0.7.0') {
    Copy-Item -LiteralPath (Join-Path (Split-Path -Parent $start) 'Max Thomas\Tether.lnk') -Destination "$pins\Tether.lnk"
} else {
    New-Pin 'Tether.lnk' $original
}
New-Pin 'Other.lnk' "$env:SystemRoot\System32\notepad.exe"
New-Pin 'Portable.lnk' "$oldRoot\portable\Tether.exe"
New-Pin 'Unknown.lnk' "$oldRoot\app-portable\Tether.exe"
$otherPins = Get-FileHash -LiteralPath "$pins\Other.lnk", "$pins\Portable.lnk", "$pins\Unknown.lnk"
if ($Legacy -eq '0.8.1') {
    Test-MigrationWizard
    if ((Test-Path -LiteralPath "$keys\Tether.Windows_is1") -or -not (Test-Path -LiteralPath $original) -or
        (Get-ProfileHash) -ne $profileHash) { throw 'Cancellation changed the legacy install' }
}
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
    Confirm-Pin 'Tether.lnk' -Copied
    if ((Test-Path -LiteralPath $original) -or -not (Test-Path -LiteralPath "$dest\Tether.exe")) {
        Get-Content -LiteralPath "$logs\setup-$script:step.txt" -Tail 24
        throw 'Expected a verified new install with cleanup interrupted after retiring the old launcher'
    }
}
Invoke-SetupTrial $setup $options
Confirm-Install
Confirm-Pin 'Tether.lnk' -Copied:(-not $custom)
foreach ($pin in $otherPins) {
    if ((Get-FileHash -LiteralPath $pin.Path).Hash -ne $pin.Hash) { throw "Setup changed the unrelated pin $($pin.Path)" }
}
if ((Test-Path -LiteralPath $original) -or -not (Test-Path -LiteralPath "$oldRoot\keep-me.txt")) {
    throw 'Legacy cleanup violated file ownership'
}
if ((Get-ProfileHash) -ne $profileHash) { throw 'Setup modified profile' }
if ((Test-Path -LiteralPath $desktop) -eq $custom) { throw 'Unexpected desktop shortcut' }
Invoke-TrialNode "$PSScriptRoot\installer-profile.mjs" verify $Legacy
if (-not $custom) {
    # Exercise the ZIP that will be published, including the migrated profile.
    Invoke-TrialNode "$PSScriptRoot\installer-profile.mjs" portable $Legacy
    Invoke-TrialNode "$logs\scripts\smoke-windows.mjs" "$stage\portable\Tether.exe"
}
# A user who already migrated keeps a pin to the deleted launcher until the
# next Setup run repairs it.
New-Pin 'Stale.lnk' "$oldRoot\Tether.exe"
Invoke-SetupTrial $setup @()
Confirm-Install
Confirm-Pin 'Stale.lnk' -Copied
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

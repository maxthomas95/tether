[Setup]
AppId=Tether.Windows
AppName=Tether
AppVersion={#Version}
AppPublisher=Max Thomas
AppPublisherURL=https://github.com/maxthomas95/tether
VersionInfoVersion={#Version}
SetupIconFile=..\assets\icon.ico
UninstallDisplayIcon={app}\Tether.exe
SetupArchitecture=x64
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=lowest
; With PrivilegesRequired=lowest, Inno Setup 7.1.1 still passes Redirection Guard
; to the Tether it launches from the Finish page. That Tether and every terminal
; under it then fail to follow user-made junctions (error 448) until restarted.
; Setup runs as the user, and CheckPath already rejects links in the destination.
RedirectionGuard=no
DefaultDirName={localappdata}\Programs\Tether
DisableDirPage=auto
AlwaysShowDirOnReadyPage=yes
UsePreviousAppDir=yes
UsePreviousTasks=yes
DisableProgramGroupPage=yes
WizardStyle=modern dynamic
SetupMutex=Tether.Windows.Setup
CloseApplications=no
RestartApplications=no
OutputDir=..\out\make\inno
OutputBaseFilename=Tether-{#Version}-Setup
Compression=lzma2/fast
SolidCompression=yes

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop shortcut"; Flags: unchecked

[Files]
Source: "{#Scratch}\manifests\*.txt"; Flags: dontcopy
Source: "{#Package}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs
Source: "{#Scratch}\installed.txt"; DestDir: "{app}"; DestName: ".tether-install"; Flags: ignoreversion; AfterInstall: VerifyPackage

[Icons]
Name: "{userprograms}\Tether"; Filename: "{app}\Tether.exe"; WorkingDir: "{app}"; AppUserModelID: "com.squirrel.tether.Tether"; AppUserModelToastActivatorCLSID: "1ab514f1-2e54-513b-b498-6efa53fea41f"; Flags: uninsneveruninstall
Name: "{userdesktop}\Tether"; Filename: "{app}\Tether.exe"; WorkingDir: "{app}"; AppUserModelID: "com.squirrel.tether.Tether"; Tasks: desktopicon; Flags: uninsneveruninstall

[Run]
Filename: "{app}\Tether.exe"; Description: "Launch Tether"; Flags: nowait postinstall skipifsilent; Check: CanLaunch

[Code]
#include "paths.iss"
#include "legacy.iss"

function InitializeSetup: Boolean;
begin
  Result := not IsAdmin;
  if not Result then SuppressibleMsgBox(UserOnly, mbError, MB_OK, IDOK);
end;

procedure InitializeWizard;
begin
  LegacyVersion := KeyValue(OldKey, 'DisplayVersion');
  if (CurrentFolder = '') and (LegacyVersion <> '') then begin
    WizardForm.SelectDirLabel.Caption := 'Update Tether ' + LegacyVersion + '. Your workspace and settings stay in your Windows profile.';
    if PointsTo(DesktopLink, LegacyRoot + '\Tether.exe') and not WizardSilent then
      WizardSelectTasks('desktopicon');
  end;
end;

function UpdateReadyMemo(Space, NewLine, UserInfo, DirInfo, TypeInfo, Components, GroupInfo, Tasks: String): String;
begin
  Result := DirInfo + NewLine + NewLine + Tasks;
  if LegacyVersion <> '' then
    Result := Result + NewLine + NewLine + 'After verification, Setup will remove the previous Tether app files from ' +
      LegacyRoot + '. Your saved workspace, connections and preferences stay in your Windows profile.' + NewLine +
      'Close Tether before continuing. Quitting stops running terminals.';
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Dir: String;
  I: Integer;
begin
  Result := '';
  try
    if TetherRunning then RaiseException(CloseFirst);
    Dir := ExpandConstant('{app}');
    CheckDestination(Dir);
    CheckLegacy(Dir);
    CheckLink(StartLink, Dir, LegacyVersion <> '');
    if WizardIsTaskSelected('desktopicon') then CheckLink(DesktopLink, Dir, LegacyVersion <> '');
    ReadManifest('payload.txt', PayloadFiles);
    for I := 0 to GetArrayLength(PayloadFiles) - 1 do
      ManifestPath(Dir, PayloadFiles[I]);
    CheckPath(Dir + '\.tether-install');
    if TetherRunning then RaiseException(CloseFirst);
  except
    Result := GetExceptionMessage;
    Log(Result);
  end;
end;

// Runs after all app files and before shortcuts or legacy retirement.
procedure VerifyPackage;
var
  Dir: String;
  I, Code: Integer;
begin
  Dir := ExpandConstant('{app}');
  for I := 0 to GetArrayLength(PayloadFiles) - 1 do
    CheckDigest(ManifestPath(Dir, PayloadFiles[I]), PayloadFiles[I]);
  if not Exec(Dir + '\Tether.exe', '--tether-setup-check "--user-data-dir=' +
    ExpandConstant('{tmp}\probe') + '"', Dir, SW_HIDE, ewWaitUntilTerminated, Code) or (Code <> 42) then
    RaiseException('The new Tether application failed its startup check. The previous installation has been kept.');
  RecordMigration(Dir);
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then begin
    RepairPins(ExpandConstant('{app}'), LegacyVersion);
    RetireLegacy;
    if not WizardIsTaskSelected('desktopicon') then
      RemoveLink(DesktopLink, ExpandConstant('{app}\Tether.exe'));
  end;
end;

function CanLaunch: Boolean;
begin
  Result := not CleanupPending;
end;

function GetCustomSetupExitCode: Integer;
begin
  Result := 0;
  if CleanupPending then Result := 12;
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if LegacyVersion = '' then Exit;
  if CurPageID = wpReady then WizardForm.NextButton.Caption := '&Update Tether';
  if CurPageID <> wpFinished then Exit;
  if CleanupPending then
    WizardForm.FinishedLabel.Caption := 'Cleanup is incomplete. Run Setup again to finish removing the old installation.'
  else if DirExists(LegacyRoot) then
    WizardForm.FinishedLabel.Caption := 'Tether was updated. Setup left logs or other files in ' + LegacyRoot + '.';
end;

function InitializeUninstall: Boolean;
begin
  Result := False;
  if IsAdmin then SuppressibleMsgBox(UserOnly, mbError, MB_OK, IDOK)
  else if TetherRunning then SuppressibleMsgBox(CloseFirst, mbError, MB_OK, IDOK)
  else if KeyValue(OldKey, 'TetherMigrationTarget') <> '' then
    SuppressibleMsgBox('Run Tether Setup again to finish the interrupted migration first.', mbError, MB_OK, IDOK)
  else begin
    try
      CheckPath(ExpandConstant('{app}'));
      Result := True;
    except
      SuppressibleMsgBox(GetExceptionMessage, mbError, MB_OK, IDOK);
    end;
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Target: String;
begin
  if CurUninstallStep = usUninstall then begin
    if TetherRunning then RaiseException(CloseFirst);
    Target := ExpandConstant('{app}\Tether.exe');
    RemoveLink(StartLink, Target);
    RemoveLink(DesktopLink, Target);
  end;
end;

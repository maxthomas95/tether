// Windows Setup only. Use known folders in the installing user's context.
const
  UninstallBase = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\';
  CurrentKey = UninstallBase + 'Tether.Windows_is1';
  OldKey = UninstallBase + 'tether';
  CloseFirst = 'Close Tether normally, including any portable copy, then retry. Quitting stops work in progress.';
  UserOnly = 'Run Tether Setup from your own account without Run as administrator.';

function Attributes(Name: String): Cardinal;
  external 'GetFileAttributesW@kernel32.dll stdcall';
function DriveType(Root: String): Cardinal;
  external 'GetDriveTypeW@kernel32.dll stdcall';

function LegacyRoot: String;
begin
  Result := ExpandConstant('{localappdata}\tether');
end;

function SamePath(A, B: String): Boolean;
begin
  Result := CompareText(RemoveBackslashUnlessRoot(A), RemoveBackslashUnlessRoot(B)) = 0;
end;

function Overlaps(A, B: String): Boolean;
begin
  A := Lowercase(AddBackslash(A));
  B := Lowercase(AddBackslash(B));
  Result := (Pos(A, B) = 1) or (Pos(B, A) = 1);
end;

// Reject junctions and symlinks at every level, including dangling links.
// Only FILE_NOT_FOUND and PATH_NOT_FOUND are safe missing-path results.
procedure CheckPath(Name: String);
var
  Attr, Err: Cardinal;
  Parent: String;
begin
  while Length(Name) > 3 do begin
    Attr := Attributes(Name);
    if Attr = $FFFFFFFF then begin
      Err := DLLGetLastError;
      if (Err <> 2) and (Err <> 3) then
        RaiseException('Cannot inspect ' + Name);
    end else if (Attr and $400) <> 0 then
      RaiseException('Choose a location without links or junctions. Check ' + Name);
    Parent := ExtractFileDir(Name);
    if Parent = Name then RaiseException('Invalid folder ' + Name);
    Name := Parent;
  end;
end;

function TetherRunning: Boolean;
var
  Locator, Services, Processes: Variant;
begin
  Locator := CreateOleObject('WbemScripting.SWbemLocator');
  Services := Locator.ConnectServer('.', 'root\CIMV2');
  Processes := Services.ExecQuery('SELECT ProcessId FROM Win32_Process WHERE Name = "Tether.exe"');
  Result := Processes.Count > 0;
end;

function FolderEmpty(Dir: String): Boolean;
var
  Item: TFindRec;
begin
  Result := True;
  if FindFirst(AddBackslash(Dir) + '*', Item) then begin
    try
      repeat
        if (Item.Name <> '.') and (Item.Name <> '..') then begin
          Result := False;
          Break;
        end;
      until not FindNext(Item);
    finally
      FindClose(Item);
    end;
  end;
end;

function KeyValue(Key, Name: String): String;
begin
  if not RegQueryStringValue(HKCU, Key, Name, Result) then Result := '';
end;

function CurrentFolder: String;
begin
  Result := KeyValue(CurrentKey, 'InstallLocation');
end;

procedure CheckDestination(Dir: String);
var
  Prior: String;
  Marker: AnsiString;
  OldVersion, NewVersion: Int64;
begin
  if (Length(Dir) <= 3) or (Copy(Dir, 2, 2) <> ':\') or
    (DriveType(Copy(Dir, 1, 3)) <> 3) or (Pos('~', Dir) > 0) or
    not SamePath(ExpandFileName(Dir), Dir) or Overlaps(Dir, LegacyRoot) or
    Overlaps(Dir, ExpandConstant('{userappdata}\Tether')) then
    RaiseException('Choose a dedicated folder on a local drive, outside your Tether profile and old installation.');
  CheckPath(Dir);
  Prior := CurrentFolder;
  if RegKeyExists(HKCU, CurrentKey) then begin
    if not SamePath(Prior, Dir) then
      RaiseException('Update Tether in its current folder. To move it, uninstall first. Your profile will be kept.');
    CheckPath(Dir + '\.tether-install');
    if not LoadStringFromFile(Dir + '\.tether-install', Marker) or
       (Trim(String(Marker)) <> 'Tether Windows setup ' + KeyValue(CurrentKey, 'DisplayVersion')) then
      RaiseException('The previous installation is unavailable or changed. Reconnect its drive or check ' + Dir);
    if not StrToVersion(KeyValue(CurrentKey, 'DisplayVersion'), OldVersion) or
       not StrToVersion('{#Version}', NewVersion) or (OldVersion > NewVersion) then
      RaiseException('Use an installer at least as recent as the installed version of Tether.');
  end else if DirExists(Dir) and not FolderEmpty(Dir) then
    RaiseException('This folder contains other files. Choose an empty folder for Tether.');
end;

function OpenLink(Link: String): Variant;
var
  Shell, Folder, Item: Variant;
begin
  // WScript.Shell converts targets through the ANSI code page, which can
  // silently change a Unicode path into the name of a different directory.
  Shell := CreateOleObject('Shell.Application');
  Folder := Shell.NameSpace(ExtractFileDir(Link));
  Item := Folder.ParseName(ExtractFileName(Link));
  Result := Item.GetLink;
end;

function PointsTo(Link, Target: String): Boolean;
var
  Shortcut: Variant;
begin
  Result := False;
  if not FileExists(Link) then Exit;
  Shortcut := OpenLink(Link);
  Result := SamePath(Shortcut.Path, Target) and (Shortcut.Arguments = '');
end;

function StartLink: String;
begin
  Result := ExpandConstant('{userprograms}\Tether.lnk');
end;

function DesktopLink: String;
begin
  Result := ExpandConstant('{userdesktop}\Tether.lnk');
end;

procedure CheckLink(Link, Dir: String; Migrating: Boolean);
begin
  if FileExists(Link) and not PointsTo(Link, Dir + '\Tether.exe') and
      not (Migrating and PointsTo(Link, LegacyRoot + '\Tether.exe')) then
    RaiseException('Please rename this custom shortcut before installing Tether: ' + Link);
end;

procedure RemoveLink(Link, Target: String);
begin
  if PointsTo(Link, Target) and not DeleteFile(Link) then
    RaiseException('Could not remove the previous shortcut ' + Link);
end;

// Squirrel pins target its root launcher or a versioned app folder. Retarget
// a pin that still works only when this run verified and retires its files.
function LegacyPin(Link, Migrating: String): Boolean;
var
  Shortcut: Variant;
  Target, Version: String;
  Root, Versioned: Boolean;
begin
  Shortcut := OpenLink(Link);
  Target := Shortcut.Path;
  Version := ExtractFileName(ExtractFileDir(Target));
  Root := SamePath(Target, LegacyRoot + '\Tether.exe');
  Versioned := (CompareText(ExtractFileName(Target), 'Tether.exe') = 0) and
    SamePath(ExtractFileDir(ExtractFileDir(Target)), LegacyRoot) and (CompareText(Copy(Version, 1, 4), 'app-') = 0);
  Version := Copy(Version, 5, Length(Version));
  Result := (Shortcut.Arguments = '') and (Root or (Versioned and (Pos('|' + Version + '|', '{#LegacyVersions}') > 0))) and
    (not FileExists(Target) or ((Migrating <> '') and (Root or (CompareText(Version, Migrating) = 0))));
end;

// Windows pins a copy of the Start shortcut, so copying the new one keeps the
// pin's name, AppUserModelID and notification activator. Best effort: a pin
// that cannot be updated never blocks the install or legacy cleanup.
procedure RepairPins(Dir, Migrating: String);
var
  Pins, Link: String;
  Item: TFindRec;
begin
  try
    if not PointsTo(StartLink, Dir + '\Tether.exe') then Exit;
    Pins := ExpandConstant('{userappdata}\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar');
    if not FindFirst(Pins + '\*.lnk', Item) then Exit;
    try
      repeat
        Link := Pins + '\' + Item.Name;
        try
          CheckPath(Link);
          if LegacyPin(Link, Migrating) then begin
            if not CopyFile(StartLink, Link, False) then RaiseException('Could not update the taskbar pin ' + Link);
            Log('Moved the taskbar pin ' + Link + ' to ' + Dir);
          end;
        except
          Log(GetExceptionMessage);
        end;
      until not FindNext(Item);
    finally
      FindClose(Item);
    end;
  except
    Log(GetExceptionMessage);
  end;
end;

// Squirrel's own uninstaller stops processes and removes the whole folder.
// Use only the embedded release list, never the registered command or a
// directory read from the registry. Leave generated logs and user files alone.
var
  LegacyVersion: String;
  LegacyFiles, PayloadFiles: TArrayOfString;
  CleanupPending: Boolean;

procedure ReadManifest(Name: String; var Lines: TArrayOfString);
begin
  if GetArrayLength(Lines) > 0 then Exit;
  ExtractTemporaryFile(Name);
  if not LoadStringsFromFile(ExpandConstant('{tmp}\') + Name, Lines) or
     (GetArrayLength(Lines) = 0) then RaiseException('Cannot read the setup inventory.');
end;

function ManifestPath(Dir, Line: String): String;
begin
  Result := AddBackslash(Dir) + Copy(Line, 66, Length(Line));
  CheckPath(Result);
end;

procedure CheckDigest(Name, Line: String);
begin
  if not FileExists(Name) or (CompareText(GetSHA256OfFile(Name), Copy(Line, 1, 64)) <> 0) then
    RaiseException('Missing or changed Tether file. Setup has left it alone. Check ' + Name);
end;

function ReadLegacyVersion: String;
var
  Children: TArrayOfString;
begin
  Result := '';
  if not RegKeyExists(HKCU, OldKey) then begin
    if FileExists(LegacyRoot + '\Update.exe') or FileExists(LegacyRoot + '\Tether.exe') then
      RaiseException('An unregistered copy exists at ' + LegacyRoot + '. Move it to a safe location before continuing.');
    Exit;
  end;
  Result := KeyValue(OldKey, 'DisplayVersion');
  if (Result = '') or (Pos('|', Result) > 0) or (Pos('|' + Result + '|', '{#LegacyVersions}') = 0) or
     (KeyValue(OldKey, 'DisplayName') <> 'Tether') or
     not SamePath(KeyValue(OldKey, 'InstallLocation'), LegacyRoot) or
     (CompareText(KeyValue(OldKey, 'UninstallString'), '"' + LegacyRoot + '\Update.exe" --uninstall') <> 0) or
     not RegGetSubkeyNames(HKCU, OldKey, Children) or (GetArrayLength(Children) <> 0) then
    RaiseException('Could not confirm the old Tether registration. Repair the original installation before updating.');
end;

procedure CheckLegacy(Dir: String);
var
  I: Integer;
  Name, Pending: String;
  Resuming: Boolean;
begin
  if LegacyVersion <> ReadLegacyVersion then
    RaiseException('The previous installation changed. Restart Setup.');
  if LegacyVersion = '' then Exit;
  Pending := KeyValue(OldKey, 'TetherMigrationTarget');
  Resuming := (Pending <> '') and SamePath(Pending, Dir) and SamePath(CurrentFolder, Dir);
  if (CurrentFolder <> '') and not Resuming then
    RaiseException('Two installations are registered without a matching migration record. Check ' + CurrentFolder + ' and ' + LegacyRoot + ' before continuing.');
  ReadManifest('legacy-' + LegacyVersion + '.txt', LegacyFiles);
  for I := 0 to GetArrayLength(LegacyFiles) - 1 do begin
    Name := ManifestPath(LegacyRoot, LegacyFiles[I]);
    if not Resuming or FileExists(Name) then CheckDigest(Name, LegacyFiles[I]);
  end;
end;

// Record the handoff only after the new files have passed their startup
// check. Without a registered new install a stale value never permits
// missing files, even if Setup rolled back after writing this value.
procedure RecordMigration(Dir: String);
begin
  if LegacyVersion = '' then Exit;
  if ReadLegacyVersion <> LegacyVersion then RaiseException('The previous installation changed. Restart Setup.');
  if not RegWriteStringValue(HKCU, OldKey, 'TetherMigrationTarget', Dir) then
    RaiseException('Could not record the upgrade location.');
end;

procedure RemoveOldFile(Line: String);
var
  Name, Dir: String;
begin
  Name := ManifestPath(LegacyRoot, Line);
  if not FileExists(Name) then Exit;
  CheckDigest(Name, Line);
  if not DeleteFile(Name) then RaiseException('A previous file is still in use. Check ' + Name);
  Dir := ExtractFileDir(Name);
  while not SamePath(Dir, LegacyRoot) do begin
    if not RemoveDir(Dir) then Break;
    Dir := ExtractFileDir(Dir);
  end;
end;

procedure FinishMigration(Dir: String);
var
  I: Integer;
begin
  if not SamePath(CurrentFolder, Dir) or not PointsTo(StartLink, Dir + '\Tether.exe') then
    RaiseException('Windows did not register the new Tether shortcut and location.');
  CheckLegacy(Dir);
  if TetherRunning then RaiseException(CloseFirst);
  RemoveLink(ExpandConstant('{userprograms}\Max Thomas\Tether.lnk'), LegacyRoot + '\Tether.exe');
  RemoveLink(DesktopLink, LegacyRoot + '\Tether.exe');
  // Retire both launch paths before any supporting files. A locked executable
  // leaves the verified new app available and the old registration retryable.
  for I := 0 to GetArrayLength(LegacyFiles) - 1 do
    if CompareText(ExtractFileName(Copy(LegacyFiles[I], 66, Length(LegacyFiles[I]))), 'Tether.exe') = 0 then
      RemoveOldFile(LegacyFiles[I]);
  for I := 0 to GetArrayLength(LegacyFiles) - 1 do RemoveOldFile(LegacyFiles[I]);
  if (ReadLegacyVersion <> LegacyVersion) or not RegDeleteKeyIncludingSubkeys(HKCU, OldKey) then
    RaiseException('Could not retire the previous Windows registration.');
  // Leave generated logs, icons, unrecognized directories and personal files.
  RemoveDir(LegacyRoot + '\packages');
  RemoveDir(LegacyRoot);
end;

procedure RetireLegacy;
var
  MessageText: String;
begin
  if LegacyVersion = '' then Exit;
  repeat
    try
      FinishMigration(ExpandConstant('{app}'));
      CleanupPending := False;
      Exit;
    except
      CleanupPending := True;
      MessageText := 'The new Tether installation is available. Previous installation cleanup is incomplete.' + #13#10#13#10 +
        GetExceptionMessage + #13#10#13#10 +
        'Retry now or run this installer again later. Do not run the previous uninstaller.';
      Log(MessageText);
    end;
  until WizardSilent or (MsgBox(MessageText, mbError, MB_RETRYCANCEL) <> IDRETRY);
end;

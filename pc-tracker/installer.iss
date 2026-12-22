; Inno Setup script for the Wthme PC tracker.
; Build with Inno Setup 6: ISCC.exe pc-tracker\installer.iss
; The installer is unsigned unless the maintainer signs it with a code-signing
; certificate after building.

#define MyAppName "Wthme PC Tracker"
#define MyAppVersion "1.3.2"
#define MyAppPublisher "Alok Choudhary"

[Setup]
AppId={{8F3B4D52-9D7A-4C2E-9B31-7A6C5D4E3F21}}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\Wthme PC Tracker
DefaultGroupName=Wthme
DisableProgramGroupPage=yes
OutputDir=..\release
OutputBaseFilename=wthme-pc-tracker-setup-{#MyAppVersion}
Compression=lzma
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=lowest

[Files]
Source: "tracker.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "WthmeTrackerGui.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "start-tracker.cmd"; DestDir: "{app}"; Flags: ignoreversion
Source: "start-tracker-gui.cmd"; DestDir: "{app}"; Flags: ignoreversion
Source: "README.md"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\Wthme PC Tracker"; Filename: "{app}\start-tracker-gui.cmd"; WorkingDir: "{app}"
Name: "{autodesktop}\Wthme PC Tracker"; Filename: "{app}\start-tracker-gui.cmd"; WorkingDir: "{app}"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Shortcuts:"

[UninstallDelete]
; Settings and unsent time created while running; not installed files.
Type: files; Name: "{app}\config.json"
Type: files; Name: "{app}\queue.json"
Type: files; Name: "{app}\pause.flag"

[Run]
Filename: "{app}\start-tracker-gui.cmd"; Description: "Open Wthme PC Tracker setup"; Flags: nowait postinstall skipifsilent

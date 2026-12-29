; SciLocalTranslate Windows Installer Script (Inno Setup 6)
; Prepared for v1.0.0 standalone Windows Setup distribution.
; Requires Inno Setup 6: winget install JRSoftware.InnoSetup
; Build: iscc /DAppVersion=0.8.1 installer\SciLocalTranslate.iss

#ifndef AppVersion
  #define AppVersion "0.8.1"
#endif

#define AppName "SciLocalTranslate"
#define AppPublisher "Ye-YiXuan"
#define AppURL "https://github.com/Ye-YiXuan/SciLocalTranslate"

[Setup]
AppId={{7E8B63E2-4F58-4D1F-A6C9-6F7B1D93A812}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher={#AppPublisher}
AppPublisherURL={#AppURL}
AppSupportURL={#AppURL}/issues
AppUpdatesURL={#AppURL}/releases
DefaultDirName={localappdata}\{#AppName}
DefaultGroupName={#AppName}
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
OutputDir=..\dist
OutputBaseFilename=SciLocalTranslate-Setup-v{#AppVersion}
LicenseFile=..\LICENSE
UninstallDisplayName={#AppName}

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Additional shortcuts:"
Name: "autostart"; Description: "Launch SciLocalTranslate on Windows startup"; GroupDescription: "Startup:"; Flags: unchecked

[Files]
Source: "..\app\*"; DestDir: "{app}\app"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "__pycache__,*.pyc"
Source: "..\browser-extension\*"; DestDir: "{app}\browser-extension"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "_metadata"
Source: "..\zotero-plugin\*"; DestDir: "{app}\zotero-plugin"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\scripts\*"; DestDir: "{app}\scripts"; Flags: ignoreversion recursesubdirs createallsubdirs; Excludes: "__pycache__,*.pyc"
Source: "..\requirements.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\config.example.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\install.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\start.vbs"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\start_debug.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\warmup_models.py"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\benchmark.py"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\LICENSE"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\README.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\README.zh-CN.md"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\start.vbs"; WorkingDir: "{app}"
Name: "{group}\{#AppName} (Debug Console)"; Filename: "{app}\start_debug.bat"; WorkingDir: "{app}"
Name: "{group}\Setup Environment (install.bat)"; Filename: "{app}\install.bat"; WorkingDir: "{app}"
Name: "{group}\Uninstall {#AppName}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\start.vbs"; WorkingDir: "{app}"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "SciLocalTranslate"; ValueData: "wscript.exe ""{app}\start.vbs"""; Flags: uninsdeletevalue; Tasks: autostart

[Run]
Filename: "{app}\install.bat"; Description: "Run offline dependency setup (install.bat)"; Flags: postinstall shellexec skipifsilent unchecked

; Note: User config.json and .scilocaltranslate/ private history are intentionally preserved on upgrade/uninstall.

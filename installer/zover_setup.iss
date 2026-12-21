; Script Inno Setup untuk ZoVer Overlay v3.0.1
; Multi-Chat Overlay & Live Stream Alert Hub untuk OBS Studio

#define MyAppName "ZoVer Overlay"
#define MyAppVersion "3.0.1"
#define MyAppPublisher "ZoVer Community"
#define MyAppURL "https://github.com/fauzan1125/Zover_Overlay_Zone"
#define MyAppExeName "ZoVer.exe"

[Setup]
AppId={{8B1A2C3D-4E5F-6A7B-8C9D-0E1F2A3B4C5D}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}
DefaultDirName={localappdata}\ZoVer
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=..\installer_output
OutputBaseFilename=ZoVer_Installer_v{#MyAppVersion}
SetupIconFile=..\logo_app.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
AppMutex=ZoVer_SingleInstance_Mutex_953D
CloseApplications=yes
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"; Flags: unchecked
Name: "startupicon"; Description: "Jalankan ZoVer saat Windows dinyalakan"; GroupDescription: "Pengaturan Startup:"; Flags: unchecked

[Files]
; Launcher C# & Core Engine Rust
Source: "..\ZoVer.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\bin\zover_engine.exe"; DestDir: "{app}\bin"; Flags: ignoreversion
Source: "..\logo_app.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\logo_platform\logo_app.png"; DestDir: "{app}\logo_platform"; Flags: ignoreversion
Source: "..\logo_platform\tiktok.jpg"; DestDir: "{app}\logo_platform"; Flags: ignoreversion
Source: "..\logo_platform\youtube.png"; DestDir: "{app}\logo_platform"; Flags: ignoreversion
Source: "..\logo_platform\kick.png"; DestDir: "{app}\logo_platform"; Flags: ignoreversion

; Konfigurasi pengguna: jangan pernah timpa atau hapus saat update/uninstall
Source: "..\config.example.json"; DestDir: "{app}"; DestName: "config.json"; Flags: onlyifdoesntexist uninsneveruninstall

; Sidecar TikTok & Node.js portable (tanpa ubah PATH sistem)
Source: "..\sidecar\tiktok_worker.js"; DestDir: "{app}\sidecar"; Flags: ignoreversion
Source: "..\sidecar\node_modules\*"; DestDir: "{app}\sidecar\node_modules"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "..\runtime\node\node.exe"; DestDir: "{app}\runtime\node"; Flags: ignoreversion

; Media alert bawaan (eksplisit 12 file ter-track, dilindungi dari overwrite & uninstall)
Source: "..\media\alerts\alertes-subs-kick.mp3"; DestDir: "{app}\media\alerts"; Flags: onlyifdoesntexist uninsneveruninstall
Source: "..\media\alerts\anime-wow-sound-effect.mp3"; DestDir: "{app}\media\alerts"; Flags: onlyifdoesntexist uninsneveruninstall
Source: "..\media\alerts\anime_girl_gif.gif"; DestDir: "{app}\media\alerts"; Flags: onlyifdoesntexist uninsneveruninstall
Source: "..\media\alerts\dance_indonesia_sticker_by_womantalk.com.gif"; DestDir: "{app}\media\alerts"; Flags: onlyifdoesntexist uninsneveruninstall
Source: "..\media\alerts\default_alert.mp3"; DestDir: "{app}\media\alerts"; Flags: onlyifdoesntexist uninsneveruninstall
Source: "..\media\alerts\default_logo.png"; DestDir: "{app}\media\alerts"; Flags: onlyifdoesntexist uninsneveruninstall
Source: "..\media\alerts\jokowi-saya-akan-lawan.mp3"; DestDir: "{app}\media\alerts"; Flags: onlyifdoesntexist uninsneveruninstall
Source: "..\media\alerts\jokowi_gif.gif"; DestDir: "{app}\media\alerts"; Flags: onlyifdoesntexist uninsneveruninstall
Source: "..\media\alerts\kaching-sound-fx.mp3"; DestDir: "{app}\media\alerts"; Flags: onlyifdoesntexist uninsneveruninstall
Source: "..\media\alerts\oeqvuzbng6beeustwfmueir4kqkdwiiaapyij.mp4"; DestDir: "{app}\media\alerts"; Flags: onlyifdoesntexist uninsneveruninstall
Source: "..\media\alerts\to_the_moon_dancing_gif_by_puffins.gif"; DestDir: "{app}\media\alerts"; Flags: onlyifdoesntexist uninsneveruninstall
Source: "..\media\alerts\undertakers-bell_2uwfcie.mp3"; DestDir: "{app}\media\alerts"; Flags: onlyifdoesntexist uninsneveruninstall

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\logo_app.ico"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\logo_app.ico"; Tasks: desktopicon
Name: "{userstartup}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\logo_app.ico"; Tasks: startupicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall skipifsilent

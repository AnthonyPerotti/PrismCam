; Instalador do PrismCam (Inno Setup 6)
; Gerado pelo scripts/build.js, que passa AppVersion, SourceDir e OutputDir.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef SourceDir
  #define SourceDir "..\dist\PrismCam"
#endif
#ifndef OutputDir
  #define OutputDir "..\dist"
#endif

[Setup]
AppId={{6F1E2B7A-9C3D-4E8F-A1B2-5D6C7E8F9A0B}
AppName=PrismCam
AppVersion={#AppVersion}
AppVerName=PrismCam {#AppVersion}
AppPublisher=Anthony Perotti
AppPublisherURL=https://github.com/AnthonyPerotti/PrismCam
AppSupportURL=https://github.com/AnthonyPerotti/PrismCam/issues
AppUpdatesURL=https://github.com/AnthonyPerotti/PrismCam/releases
VersionInfoVersion={#AppVersion}
; Instala na pasta do usuario: nao pede administrador e permite atualizar em silencio
PrivilegesRequired=lowest
DefaultDirName={localappdata}\Programs\PrismCam
DisableProgramGroupPage=yes
DisableDirPage=auto
OutputDir={#OutputDir}
OutputBaseFilename=PrismCam-Setup-{#AppVersion}
SetupIconFile=icon.ico
UninstallDisplayIcon={app}\PrismCam.exe
UninstallDisplayName=PrismCam
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
CloseApplications=force
RestartApplications=no
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "brazilianportuguese"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[InstallDelete]
; Remove os arquivos da versao anterior para nao sobrar codigo antigo
Type: filesandordirs; Name: "{app}\app"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\PrismCam"; Filename: "{app}\PrismCam.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\PrismCam"; Filename: "{app}\PrismCam.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
; Instalacao normal: oferece abrir o programa no fim
Filename: "{app}\PrismCam.exe"; Description: "{cm:LaunchProgram,PrismCam}"; Flags: nowait postinstall skipifsilent
; Atualizacao automatica (modo silencioso com /RELAUNCH=1): reabre o PrismCam sozinho
Filename: "{app}\PrismCam.exe"; Parameters: "--updated"; Flags: nowait; Check: ShouldRelaunch

[UninstallRun]
Filename: "{cmd}"; Parameters: "/c taskkill /f /t /im PrismCam.exe"; Flags: runhidden; RunOnceId: "KillPrismCam"

[Code]
function ShouldRelaunch(): Boolean;
begin
  Result := WizardSilent() and (ExpandConstant('{param:RELAUNCH|0}') = '1');
end;

// Fecha uma instancia aberta (e os FFmpeg filhos) antes de copiar os arquivos
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
begin
  Exec(ExpandConstant('{cmd}'), '/c taskkill /f /t /im PrismCam.exe', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(800);
  Result := '';
end;

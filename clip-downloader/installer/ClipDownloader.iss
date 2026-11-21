#ifndef AppVersion
  #error Build through make-installer.ps1 so release-version.txt supplies AppVersion.
#endif
#include "dependencies.generated.iss"

[Setup]
AppId={{BA4F05CF-BAD3-49BB-99F1-6FE71A5663D3}
AppName=Clip Downloader
AppVersion={#AppVersion}
AppPublisher=Clip Downloader
DefaultDirName={localappdata}\Programs\Clip Downloader
DefaultGroupName=Clip Downloader
DisableDirPage=no
DisableProgramGroupPage=yes
AllowNoIcons=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.19041
WizardStyle=modern
SetupIconFile=..\bin\app.ico
UninstallDisplayIcon={app}\Clip Downloader.exe
UninstallDisplayName=Clip Downloader
OutputDir=..\dist
OutputBaseFilename=ClipDownloaderSetup-{#AppVersion}
Compression=lzma2
SolidCompression=yes
ArchiveExtraction=enhanced/nopassword
InfoBeforeFile=INSTALLATION.txt
CloseApplications=yes
RestartApplications=no
ExtraDiskSpaceRequired=550000000
VersionInfoDescription=Clip Downloader Setup
VersionInfoVersion={#AppVersion}.0

[Tasks]
Name: desktopicon; Description: "Create a &desktop shortcut"; GroupDescription: "Shortcuts:"; Flags: unchecked

[Files]
Source: "..\bin\Clip Downloader.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\bin\Clip Downloader.exe.config"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\bin\Clip Downloader.Updater.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\bin\Clip Downloader.Updater.exe.config"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\bin\app.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "THIRD-PARTY-NOTICES.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "INSTALLATION.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "dependencies.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "{tmp}\clip-yt-dlp.exe"; DestDir: "{app}\tools\yt-dlp"; DestName: "yt-dlp.exe"; Flags: external ignoreversion
Source: "{tmp}\clip-node\{#NodeRoot}\node.exe"; DestDir: "{app}\tools\node"; Flags: external ignoreversion
Source: "{tmp}\clip-node\{#NodeRoot}\LICENSE"; DestDir: "{app}\tools\node"; Flags: external ignoreversion
Source: "{tmp}\clip-ffmpeg\{#FfmpegRoot}\bin\ffmpeg.exe"; DestDir: "{app}\tools\ffmpeg\bin"; Flags: external ignoreversion
Source: "{tmp}\clip-ffmpeg\{#FfmpegRoot}\bin\ffprobe.exe"; DestDir: "{app}\tools\ffmpeg\bin"; Flags: external ignoreversion
Source: "{tmp}\clip-ffmpeg\{#FfmpegRoot}\LICENSE"; DestDir: "{app}\tools\ffmpeg"; Flags: external ignoreversion
Source: "{tmp}\clip-ffmpeg\{#FfmpegRoot}\README.txt"; DestDir: "{app}\tools\ffmpeg"; Flags: external ignoreversion

[Icons]
Name: "{group}\Clip Downloader"; Filename: "{app}\Clip Downloader.exe"; WorkingDir: "{app}"; Check: not WizardNoIcons
Name: "{autodesktop}\Clip Downloader"; Filename: "{app}\Clip Downloader.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\Clip Downloader.exe"; Description: "Open Clip Downloader"; Flags: nowait postinstall skipifsilent

[Code]
var
  DownloadPage: TDownloadWizardPage;
  ExtractionPage: TExtractionWizardPage;
  DependenciesReady: Boolean;

function InitializeSetup: Boolean;
var
  Release: Cardinal;
begin
  Result := RegQueryDWordValue(HKLM64, 'SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full', 'Release', Release) and (Release >= 528040);
  if not Result then
    SuppressibleMsgBox('Clip Downloader requires Microsoft .NET Framework 4.8. Install Windows updates or .NET Framework 4.8, then run Setup again.', mbCriticalError, MB_OK, IDOK);
end;

procedure InitializeWizard;
begin
  DownloadPage := CreateDownloadPage('Downloading required tools', 'Internet access is required. Files are checked before installation.', nil);
  DownloadPage.ShowBaseNameInsteadOfUrl := True;
  ExtractionPage := CreateExtractionPage('Preparing required tools', 'Unpacking private copies for Clip Downloader.', nil);
  ExtractionPage.ShowArchiveInsteadOfFile := True;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if DependenciesReady then exit;
  try
    DownloadPage.Clear;
    DownloadPage.Add('{#YtDlpUrl}', 'clip-yt-dlp.exe', '{#YtDlpSha256}');
    DownloadPage.Add('{#NodeUrl}', 'clip-node.7z', '{#NodeSha256}');
    DownloadPage.Add('{#FfmpegUrl}', 'clip-ffmpeg.7z', '{#FfmpegSha256}');
    DownloadPage.Show;
    try
      DownloadPage.Download;
    finally
      DownloadPage.Hide;
    end;
    ExtractionPage.Clear;
    ExtractionPage.Add(ExpandConstant('{tmp}\clip-node.7z'), ExpandConstant('{tmp}\clip-node'), True);
    ExtractionPage.Add(ExpandConstant('{tmp}\clip-ffmpeg.7z'), ExpandConstant('{tmp}\clip-ffmpeg'), True);
    ExtractionPage.Show;
    try
      ExtractionPage.Extract;
    finally
      ExtractionPage.Hide;
    end;
    DependenciesReady := True;
  except
    Result := 'Required tools could not be prepared. Check your internet connection and available disk space, then retry.' + #13#10 + GetExceptionMessage;
    Log(Result);
  end;
end;

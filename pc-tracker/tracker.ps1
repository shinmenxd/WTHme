# Wthme PC tracker
# Notes the app or browser window you use now and sends the time to Wthme.
# It reads the title of the active window only. It never reads files, keys, or page content.
# Close this window or press Ctrl+C to stop it.

param(
  [string]$Server = '',
  [string]$Token = '',
  [int]$FlushSeconds = 30,
  [int]$PollSeconds = 2,
  [int]$IdleSeconds = 120,
  [int]$RunSeconds = 0,
  [switch]$NoPrompt
)

$ErrorActionPreference = 'Stop'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$ConfigPath = Join-Path $Here 'config.json'

try { $Host.UI.RawUI.WindowTitle = 'Wthme PC tracker (running)' } catch {}

# ----------------------------- settings -----------------------------

$config = $null
if (Test-Path $ConfigPath) {
  try {
    $config = Get-Content -Path $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
  } catch {
    $config = $null
  }
}

if (-not $Server) {
  if ($config -and $config.serverUrl) { $Server = [string]$config.serverUrl } else { $Server = 'http://127.0.0.1:8787' }
}
if (-not $Token -and $config -and $config.token) { $Token = [string]$config.token }
$Server = $Server.Trim().TrimEnd('/')

if (-not $Token) {
  if ($NoPrompt) {
    Write-Host 'No tracker token found. Add it to pc-tracker/config.json.' -ForegroundColor Red
    exit 1
  }
  Write-Host ''
  Write-Host 'Wthme PC tracker needs your tracker token.' -ForegroundColor Cyan
  Write-Host 'Open Wthme -> Learning. In the tracker card, click "Copy token".'
  Write-Host ''
  $ServerInput = Read-Host "Wthme server address [$Server]"
  if ($ServerInput.Trim()) { $Server = $ServerInput.Trim().TrimEnd('/') }
  $Token = (Read-Host 'Paste tracker token').Trim()
  if ($Token.Length -lt 16) {
    Write-Host 'That token is too short. Nothing was saved.' -ForegroundColor Red
    exit 1
  }
  $toSave = @{ serverUrl = $Server; token = $Token } | ConvertTo-Json
  Set-Content -Path $ConfigPath -Value $toSave -Encoding UTF8
  Write-Host "Saved your settings in $ConfigPath"
}

# ----------------------------- Windows calls -----------------------------

Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class WthmeWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("kernel32.dll")] public static extern uint GetTickCount();
  public static string WindowTitle(IntPtr hWnd) {
    int len = GetWindowTextLength(hWnd);
    if (len <= 0) return "";
    StringBuilder sb = new StringBuilder(len + 1);
    GetWindowText(hWnd, sb, sb.Capacity);
    return sb.ToString();
  }
  public static uint IdleMilliseconds() {
    LASTINPUTINFO info = new LASTINPUTINFO();
    info.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
    if (!GetLastInputInfo(ref info)) return 0;
    return unchecked(GetTickCount() - info.dwTime);
  }
}
"@

$BrowserMap = @{
  'chrome'   = 'Google Chrome'
  'msedge'   = 'Microsoft Edge'
  'firefox'  = 'Firefox'
  'brave'    = 'Brave'
  'opera'    = 'Opera'
  'vivaldi'  = 'Vivaldi'
  'arc'      = 'Arc'
}

$AppMap = @{
  'code'              = 'VS Code'
  'devenv'            = 'Visual Studio'
  'winword'           = 'Microsoft Word'
  'excel'             = 'Microsoft Excel'
  'powerpnt'          = 'Microsoft PowerPoint'
  'outlook'           = 'Microsoft Outlook'
  'onenote'           = 'Microsoft OneNote'
  'msteams'           = 'Microsoft Teams'
  'ms-teams'          = 'Microsoft Teams'
  'notepad'           = 'Notepad'
  'notepad++'         = 'Notepad++'
  'idea64'            = 'IntelliJ IDEA'
  'pycharm64'         = 'PyCharm'
  'webstorm64'        = 'WebStorm'
  'sublime_text'      = 'Sublime Text'
  'spotify'           = 'Spotify'
  'discord'           = 'Discord'
  'slack'             = 'Slack'
  'whatsapp'          = 'WhatsApp'
  'telegram'          = 'Telegram'
  'explorer'          = 'File Explorer'
  'cmd'               = 'Command Prompt'
  'powershell'        = 'PowerShell'
  'pwsh'              = 'PowerShell'
  'windowsterminal'   = 'Windows Terminal'
  'mintty'            = 'Git Bash'
  'obs64'             = 'OBS Studio'
  'zoom'              = 'Zoom'
  'acrobat'           = 'Adobe Acrobat'
  'acrord32'          = 'Adobe Acrobat'
  'figma'             = 'Figma'
  'notion'            = 'Notion'
  'canva'             = 'Canva'
  'postman'           = 'Postman'
  'eclipse'           = 'Eclipse'
  'codeblocks'        = 'Code::Blocks'
  'rstudio'           = 'RStudio'
  'matlab'            = 'MATLAB'
  'blender'           = 'Blender'
  'vlc'               = 'VLC'
  'photoshop'         = 'Adobe Photoshop'
  'illustrator'       = 'Adobe Illustrator'
  'calc'              = 'Calculator'
  'mspaint'           = 'Paint'
}

$SkipTitlePattern = '^(Program Manager|Windows Input Experience|Search|SearchHost|Start|Task Switching|Lock screen|Wthme PC tracker.*)$'
$BrowserSuffixPattern = '\s[-—]\s(Google Chrome|Microsoft Edge|Mozilla Firefox|Firefox|Brave|Opera|Vivaldi|Arc)( and \d+ more pages?)?$'

function Get-WindowInfo {
  try {
    $hwnd = [WthmeWin]::GetForegroundWindow()
    if ($hwnd -eq [IntPtr]::Zero) { return $null }

    [uint32]$winPid = 0
    [void][WthmeWin]::GetWindowThreadProcessId($hwnd, [ref]$winPid)
    if ($winPid -eq 0) { return $null }

    $proc = Get-Process -Id $winPid -ErrorAction Stop
    $title = ([WthmeWin]::WindowTitle($hwnd)).Trim()
    if (-not $title) { return $null }
    if ($title -match $SkipTitlePattern) { return $null }
    # Skip the Wthme site in a browser so its own time is not logged.
    if ($title -match 'focus together' -or $title -match '^Wthme\s[-—]') { return $null }

    $procName = $proc.ProcessName.ToLowerInvariant()

    if ($BrowserMap.ContainsKey($procName)) {
      $name = $BrowserMap[$procName]
      $topic = ($title -replace $BrowserSuffixPattern, '').Trim()
      if (-not $topic) { $topic = $name }
      return @{ Kind = 'website'; Name = $name; Topic = $topic }
    }

    if ($AppMap.ContainsKey($procName)) {
      $name = $AppMap[$procName]
    } else {
      $name = $proc.ProcessName
      if ($name.Length -gt 40) { $name = $name.Substring(0, 40) }
    }
    if ($title.Length -gt 120) { $title = $title.Substring(0, 120) }
    return @{ Kind = 'tool'; Name = $name; Topic = $title }
  } catch {
    return $null
  }
}

# ----------------------------- sending -----------------------------

$pending = @{}
$tokenSafe = $Token

function Send-Pending {
  $ready = @()
  foreach ($key in @($pending.Keys)) {
    $item = $pending[$key]
    if ($item.seconds -ge 5) { $ready += $key }
  }
  if ($ready.Count -eq 0) { return }

  $entries = @()
  foreach ($key in $ready) {
    $item = $pending[$key]
    $entries += @{
      kind      = $item.kind
      name      = $item.name
      topic     = $item.topic
      seconds   = [int][Math]::Round($item.seconds)
      startedAt = $item.startedAt
    }
  }

  try {
    $body = @{ entries = @($entries) } | ConvertTo-Json -Depth 5 -Compress
    $headers = @{ Authorization = "Bearer $tokenSafe" }
    # Windows PowerShell 5.1 needs TLS 1.2 for https servers.
    try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}
    $result = Invoke-RestMethod -Uri "$Server/api/tracker/activity" -Method Post -ContentType 'application/json' -Headers $headers -Body $body -TimeoutSec 20
    foreach ($key in $ready) { $pending.Remove($key) }
    $stamp = Get-Date -Format 'HH:mm:ss'
    $saved = 0
    if ($null -ne $result.saved) { $saved = $result.saved }
    Write-Host "[$stamp] Sent $($ready.Count) entries. Saved: $saved." -ForegroundColor Green
  } catch {
    $stamp = Get-Date -Format 'HH:mm:ss'
    Write-Host "[$stamp] Could not send: $($_.Exception.Message). Will try again." -ForegroundColor Yellow
  }
}

# ----------------------------- main loop -----------------------------

Write-Host ''
Write-Host 'Wthme PC tracker is running.' -ForegroundColor Green
Write-Host "Server: $Server"
Write-Host "It notes the app or browser tab in front of you and sends the time every $FlushSeconds seconds."
Write-Host 'Close this window or press Ctrl+C to stop.'
Write-Host ''

$pending = @{}
$last = Get-Date
$lastFlush = $last
$startedAt = $last
$lastLabel = ''

while ($true) {
  Start-Sleep -Seconds $PollSeconds
  $now = Get-Date
  $delta = ($now - $last).TotalSeconds
  $last = $now
  if ($delta -lt 0 -or $delta -gt ($PollSeconds * 5)) { $delta = $PollSeconds }

  $info = $null
  try {
    $idleMs = [WthmeWin]::IdleMilliseconds()
    if ($idleMs -lt ($IdleSeconds * 1000)) { $info = Get-WindowInfo }
  } catch {
    $info = $null
  }

  if ($null -ne $info) {
    $key = "$($info.Kind)|$($info.Name)|$($info.Topic)"
    if ($pending.ContainsKey($key)) {
      $pending[$key].seconds += $delta
    } else {
      $pending[$key] = @{
        kind      = $info.Kind
        name      = $info.Name
        topic     = $info.Topic
        seconds   = $delta
        startedAt = $now.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
      }
    }
  }

  if (($now - $lastFlush).TotalSeconds -ge $FlushSeconds) {
    $lastFlush = $now
    Send-Pending
  }

  if ($RunSeconds -gt 0 -and (($now - $startedAt).TotalSeconds -ge $RunSeconds)) { break }
}

Send-Pending
Write-Host 'Wthme PC tracker stopped.' -ForegroundColor Cyan

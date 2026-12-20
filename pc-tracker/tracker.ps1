# Wthme PC tracker
# Notes the app or game you use now and sends the time to Wthme.
# Privacy: it sends only the mapped app/game name. Window titles are optional
# (-CollectTitles or "collectTitles": true in config.json). It never reads files,
# keystrokes, passwords, screenshots, page content, camera, or microphone.
#
# Controls:
#   - Pause: create a file named pause.flag next to this script (or pass -PauseFile).
#   - Exclude private apps: list process names in exclude.txt (one per line, # = comment)
#     or in config.json as "excludeApps": ["chrome", "discord"].
#   - Offline: unsent time is kept in queue.json and retried with the same ids.
# Close this window or press Ctrl+C to stop it.

param(
  [string]$Server = '',
  [string]$Token = '',
  [ValidateRange(5, 86400)]
  [int]$FlushSeconds = 30,
  [ValidateRange(1, 86400)]
  [int]$PollSeconds = 2,
  [ValidateRange(10, 86400)]
  [int]$IdleSeconds = 120,
  [int]$RunSeconds = 0,
  [switch]$NoPrompt,
  [switch]$CollectTitles,
  [string]$ExcludedApps = '',
  [string]$PauseFile = '',
  [string]$QueueFile = '',
  [string]$ConfigPath = '',
  [string]$ExcludeFile = '',
  [string]$SimulateFile = '',
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not $ConfigPath) { $ConfigPath = Join-Path $Here 'config.json' }
if (-not $PauseFile) { $PauseFile = Join-Path $Here 'pause.flag' }
if (-not $QueueFile) { $QueueFile = Join-Path $Here 'queue.json' }
if (-not $ExcludeFile) { $ExcludeFile = Join-Path $Here 'exclude.txt' }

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

function Protect-TrackerToken([string]$plain) {
  # Windows PowerShell encrypts SecureString with DPAPI for this Windows user.
  $secure = ConvertTo-SecureString $plain -AsPlainText -Force
  return ConvertFrom-SecureString $secure
}

function Unprotect-TrackerToken([string]$protected) {
  try {
    $secure = ConvertTo-SecureString $protected
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
      return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    } finally {
      [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    }
  } catch {
    return ''
  }
}

function Save-TrackerConfig([string]$serverUrl, [string]$plainToken) {
  $saved = [ordered]@{
    serverUrl = $serverUrl
    tokenProtected = Protect-TrackerToken $plainToken
  }
  if ($config -and $config.collectTitles -eq $true) { $saved.collectTitles = $true }
  if ($config -and $config.excludeApps) { $saved.excludeApps = @($config.excludeApps) }
  $saved | ConvertTo-Json | Set-Content -Path $ConfigPath -Encoding UTF8
}

if (-not $Server) {
  if ($config -and $config.serverUrl) { $Server = [string]$config.serverUrl } else { $Server = 'http://127.0.0.1:8787' }
}
if (-not $Token -and $config -and $config.tokenProtected) {
  $Token = Unprotect-TrackerToken ([string]$config.tokenProtected)
}
if (-not $Token -and $config -and $config.token) {
  # Older versions saved a plain token. Use it once, then rewrite the config
  # with Windows DPAPI protection and no plain token.
  $Token = [string]$config.token
  if (-not $SimulateFile -and -not $DryRun) {
    try { Save-TrackerConfig $Server $Token } catch {}
  }
}
if ($config -and ($config.collectTitles -eq $true)) { $CollectTitles = $true }
$Server = $Server.Trim().TrimEnd('/')

$excluded = New-Object System.Collections.Generic.HashSet[string]
function Add-Excluded([string]$raw) {
  foreach ($part in ($raw -split '[,\r\n]+')) {
    $clean = $part.Trim().ToLowerInvariant()
    if ($clean.EndsWith('.exe')) { $clean = $clean.Substring(0, $clean.Length - 4) }
    if ($clean -and -not $clean.StartsWith('#')) { [void]$excluded.Add($clean) }
  }
}
if ($ExcludedApps) { Add-Excluded $ExcludedApps }
if ($config -and $config.excludeApps) { Add-Excluded ([string]::Join(',', @($config.excludeApps))) }
if (Test-Path $ExcludeFile) {
  try { Add-Excluded (Get-Content -Path $ExcludeFile -Raw -Encoding UTF8) } catch {}
}

function Test-TrackerServerUrl([string]$url) {
  [Uri]$uri = $null
  if (-not [Uri]::TryCreate($url, [UriKind]::Absolute, [ref]$uri) -or
      ($uri.Scheme -ne 'http' -and $uri.Scheme -ne 'https')) {
    Write-Host 'The Wthme address must start with http:// or https:// (for example http://127.0.0.1:8787).' -ForegroundColor Red
    return $false
  }
  if ($uri.AbsolutePath -and $uri.AbsolutePath -ne '/') {
    Write-Host "Warning: the address has a path ($($uri.AbsolutePath)). The tracker sends to $url/api/tracker/activity - usually the address is just the site root." -ForegroundColor Yellow
  }
  $localHosts = @('localhost', '127.0.0.1', '::1', '[::1]')
  if ($uri.Scheme -eq 'http' -and $localHosts -notcontains $uri.Host.ToLowerInvariant()) {
    Write-Host 'Warning: http:// to a non-local address sends your tracker token unencrypted. Use https:// if the site supports it.' -ForegroundColor Yellow
  }
  return $true
}

if (-not $SimulateFile -and -not $DryRun) {
  if (-not $Token) {
    if ($NoPrompt) {
      Write-Host 'No tracker token found. Add it to pc-tracker/config.json.' -ForegroundColor Red
      exit 1
    }
    Write-Host ''
    Write-Host 'Wthme PC tracker needs your tracker token.' -ForegroundColor Cyan
    Write-Host 'Open Wthme -> Learning, allow auto-tracking, then in the tracker card click "Copy token".'
    Write-Host ''
    $ServerInput = Read-Host "Wthme server address [$Server]"
    if ($ServerInput.Trim()) { $Server = $ServerInput.Trim().TrimEnd('/') }
    if (-not (Test-TrackerServerUrl $Server)) { exit 1 }
    $Token = (Read-Host 'Paste tracker token').Trim()
    if ($Token.Length -lt 16) {
      Write-Host 'That token is too short. Nothing was saved.' -ForegroundColor Red
      exit 1
    }
    Save-TrackerConfig $Server $Token
    Write-Host "Saved your settings in $ConfigPath"
    Write-Host 'The tracker token is protected for this Windows user with DPAPI.'
  }
}

# ----------------------------- Windows calls -----------------------------
# Skipped in simulation / dry-run so tests can run without Windows APIs.

if (-not $SimulateFile -and -not $DryRun) {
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
}

# ----------------------------- classification -----------------------------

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
  'cursor'            = 'Cursor'
  'anki'              = 'Anki'
  'obsidian'          = 'Obsidian'
}

# Process name (lower case, without .exe) -> game name.
# Games classify as Kind "game" so they show up as e.g. "GTA 5 - Gaming - 5 hours".
$GameMap = @{
  'gta5'              = 'GTA 5'
  'playgtav'          = 'GTA 5'
  'gtav'              = 'GTA 5'
  'gta5_enhanced'     = 'GTA 5'
  'rdr2'              = 'Red Dead Redemption 2'
  'minecraft'         = 'Minecraft'
  'minecraft.windows' = 'Minecraft'
  'minecraftlauncher' = 'Minecraft'
  'javaw'             = 'Minecraft'
  'cs2'               = 'Counter-Strike 2'
  'csgo'              = 'Counter-Strike'
  'valorant'          = 'Valorant'
  'valorant-win64-shipping' = 'Valorant'
  'fortniteclient-win64-shipping' = 'Fortnite'
  'r5apex'            = 'Apex Legends'
  'tslgame'           = 'PUBG'
  'eldenring'         = 'Elden Ring'
  'dota2'             = 'Dota 2'
  'league of legends' = 'League of Legends'
  'leagueclient'      = 'League of Legends'
  'overwatch'         = 'Overwatch'
  'witcher3'          = 'The Witcher 3'
  'cyberpunk2077'     = 'Cyberpunk 2077'
  'stardew valley'    = 'Stardew Valley'
  'among us'          = 'Among Us'
  'rocketleague'      = 'Rocket League'
  'fifa23'            = 'FIFA 23'
  'fc24'              = 'EA Sports FC 24'
  'fc25'              = 'EA Sports FC 25'
  'forzahorizon5'     = 'Forza Horizon 5'
  'skyrimse'          = 'Skyrim'
  'terraria'          = 'Terraria'
  'robloxplayerbeta'  = 'Roblox'
  'robloxplayer'      = 'Roblox'
  'brawlhalla'        = 'Brawlhalla'
  'hl2'               = 'Half-Life 2'
  'sekiro'            = 'Sekiro'
  'dark souls iii'    = 'Dark Souls III'
  'darksoulsiii'      = 'Dark Souls III'
  'hollow_knight'     = 'Hollow Knight'
  'cuphead'           = 'Cuphead'
  'genshinimpact'     = 'Genshin Impact'
  'battle.net'        = 'Battle.net'
}

$SkipTitlePattern = '^(Program Manager|Windows Input Experience|Search|SearchHost|Start|Task Switching|Lock screen|Wthme PC tracker.*)$'
$BrowserSuffixPattern = '\s[-\u2014]\s(Google Chrome|Microsoft Edge|Mozilla Firefox|Firefox|Brave|Opera|Vivaldi|Arc)( and \d+ more pages?)?$'

function Test-Excluded([string]$procName) {
  if (-not $procName) { return $false }
  $lower = $procName.Trim().ToLowerInvariant()
  if ($lower.EndsWith('.exe')) { $lower = $lower.Substring(0, $lower.Length - 4) }
  return $excluded.Contains($lower)
}

# Pure classifier: process name + optional window title -> @{ Kind; Name; Topic } or $null.
function Resolve-Activity {
  param(
    [string]$ProcessName,
    [string]$Title = '',
    [bool]$UseTitles = $false
  )
  if (-not $ProcessName) { return $null }
  $procName = $ProcessName.Trim().ToLowerInvariant()
  if ($procName.EndsWith('.exe')) { $procName = $procName.Substring(0, $procName.Length - 4) }
  if (-not $procName) { return $null }
  if (Test-Excluded $procName) { return $null }

  $cleanTitle = ($Title -replace '\s+', ' ').Trim()

  if ($GameMap.ContainsKey($procName)) {
    $gameName = $GameMap[$procName]
    $topic = 'Gaming'
    if ($UseTitles -and $cleanTitle) { $topic = $cleanTitle }
    return @{ Kind = 'game'; Name = $gameName; Topic = $topic }
  }

  if ($BrowserMap.ContainsKey($procName)) {
    $browserName = $BrowserMap[$procName]
    if ($UseTitles -and $cleanTitle) {
      $topic = ($cleanTitle -replace $BrowserSuffixPattern, '').Trim()
      if (-not $topic) { $topic = $browserName }
      if ($topic.Length -gt 120) { $topic = $topic.Substring(0, 120) }
      return @{ Kind = 'website'; Name = $browserName; Topic = $topic }
    }
    return @{ Kind = 'tool'; Name = $browserName; Topic = 'Browsing' }
  }

  $name = $procName
  if ($AppMap.ContainsKey($procName)) { $name = $AppMap[$procName] } else { $name = $ProcessName.Trim() }
  $topic = $name
  if ($UseTitles -and $cleanTitle) { $topic = $cleanTitle }
  if ($topic.Length -gt 120) { $topic = $topic.Substring(0, 120) }
  return @{ Kind = 'tool'; Name = $name; Topic = $topic }
}

function Get-WindowInfo {
  try {
    $hwnd = [WthmeWin]::GetForegroundWindow()
    if ($hwnd -eq [IntPtr]::Zero) { return $null }

    [uint32]$winPid = 0
    [void][WthmeWin]::GetWindowThreadProcessId($hwnd, [ref]$winPid)
    if ($winPid -eq 0) { return $null }

    $proc = Get-Process -Id $winPid -ErrorAction Stop
    $procName = $proc.ProcessName.ToLowerInvariant()
    if (Test-Excluded $procName) { return $null }

    $title = ([WthmeWin]::WindowTitle($hwnd)).Trim()
    if ($title) {
      if ($title -match $SkipTitlePattern) { return $null }
      # Skip the Wthme site in a browser so its own time is not logged.
      if ($title -match 'focus together' -or $title -match '^Wthme\s[-\u2014]') { return $null }
    } elseif (-not ($GameMap.ContainsKey($procName) -or $AppMap.ContainsKey($procName) -or $BrowserMap.ContainsKey($procName))) {
      # A blank title still counts for a mapped game/app/browser (some games
      # have no title), but an unknown process with no title is not logged.
      return $null
    }

    # Read the window title only when titles are allowed (privacy).
    $useTitles = [bool]$CollectTitles
    $info = Resolve-Activity -ProcessName $proc.ProcessName -Title $(if ($useTitles) { $title } else { '' }) -UseTitles $useTitles
    if ($null -eq $info) { return $null }
    return $info
  } catch {
    return $null
  }
}

# ----------------------------- state -----------------------------

$pending = @{}
$tokenSafe = $Token
$script:ConsentOffWarned = $false

function New-EntryId {
  return [guid]::NewGuid().ToString()
}

function Add-Sample {
  param($info, [double]$delta, [DateTime]$now, [System.Collections.IDictionary]$store)
  if ($null -eq $info -or $delta -le 0) { return }
  $key = "$($info.Kind)|$($info.Name)|$($info.Topic)"
  if ($store.ContainsKey($key)) {
    $store[$key].seconds += $delta
  } else {
    $store[$key] = @{
      id        = (New-EntryId)
      kind      = $info.Kind
      name      = $info.Name
      topic     = $info.Topic
      seconds   = $delta
      startedAt = $now.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    }
  }
}

function Get-SendableEntries {
  param([System.Collections.IDictionary]$store, [DateTime]$now)
  $entries = @()
  foreach ($key in @($store.Keys)) {
    $item = $store[$key]
    $secs = [int][Math]::Round($item.seconds)
    if ($secs -lt 5) { continue }
    if ($secs -gt 6 * 60 * 60) { $secs = 6 * 60 * 60 }
    # Use a moving window ending now so overlap detection stays accurate.
    $start = $now.ToUniversalTime().AddSeconds(-$secs).ToString('yyyy-MM-ddTHH:mm:ssZ')
    $entries += @{
      id        = [string]$item.id
      kind      = $item.kind
      name      = $item.name
      topic     = $item.topic
      seconds   = $secs
      startedAt = $start
      _key      = $key
    }
  }
  return ,$entries
}

function Save-Queue {
  param([System.Collections.IDictionary]$store)
  try {
    $list = @()
    foreach ($key in @($store.Keys)) {
      $item = $store[$key]
      $list += @{
        key       = $key
        id        = $item.id
        kind      = $item.kind
        name      = $item.name
        topic     = $item.topic
        seconds   = $item.seconds
        startedAt = $item.startedAt
      }
    }
    $json = @{ entries = @($list) } | ConvertTo-Json -Depth 5 -Compress
    Set-Content -Path $QueueFile -Value $json -Encoding UTF8
  } catch {}
}

function Load-Queue {
  param([System.Collections.IDictionary]$store)
  if (-not (Test-Path $QueueFile)) { return }
  try {
    $raw = Get-Content -Path $QueueFile -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($item in @($raw.entries)) {
      if ($null -eq $item -or -not $item.id -or -not $item.name) { continue }
      $key = [string]$item.key
      if (-not $key) { $key = "$($item.kind)|$($item.name)|$($item.topic)" }
      $store[$key] = @{
        id        = [string]$item.id
        kind      = [string]$item.kind
        name      = [string]$item.name
        topic     = [string]$item.topic
        seconds   = [double]$item.seconds
        startedAt = [string]$item.startedAt
      }
    }
  } catch {}
}

function Send-Pending {
  param([System.Collections.IDictionary]$store)
  $entries = Get-SendableEntries -store $store -now (Get-Date)
  if ($entries.Count -eq 0) { return @{ saved = 0; skipped = 0; sent = 0 } }

  $wire = @()
  foreach ($entry in $entries) {
    $wire += @{
      id        = $entry.id
      kind      = $entry.kind
      name      = $entry.name
      topic     = $entry.topic
      seconds   = $entry.seconds
      startedAt = $entry.startedAt
    }
  }

  if ($DryRun) {
    return @{ saved = 0; skipped = 0; sent = 0; dryRunEntries = $wire }
  }

  # Windows PowerShell 5.1 needs TLS 1.2 for https servers.
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}
  $headers = @{ Authorization = "Bearer $tokenSafe" }
  $totalSaved = 0
  $totalSent = 0
  $consentOff = $false

  # Send in chunks of 100: the server only accepts the first 100 entries of
  # a request, so a bigger queue must not be sent (and deleted) in one go.
  # Only chunks the server acknowledged are removed from the queue.
  for ($offset = 0; $offset -lt $entries.Count; $offset += 100) {
    $lastIndex = [Math]::Min($offset + 99, $entries.Count - 1)
    $chunkEntries = @($entries[$offset..$lastIndex])
    $chunkWire = @($wire[$offset..$lastIndex])
    try {
      $body = @{ entries = @($chunkWire) } | ConvertTo-Json -Depth 5 -Compress
      $result = Invoke-RestMethod -Uri "$Server/api/tracker/activity" -Method Post -ContentType 'application/json' -Headers $headers -Body $body -TimeoutSec 20
      # A captive portal or wrong address can answer 200 with an HTML page.
      # Only a reply with a numeric "saved" count acknowledges the entries.
      $savedValue = $null
      if ($null -ne $result -and $result -isnot [string]) { $savedValue = $result.saved }
      if ($savedValue -isnot [int] -and $savedValue -isnot [long] -and
          $savedValue -isnot [double] -and $savedValue -isnot [decimal]) {
        throw 'Unexpected reply from the server (no saved count); check the Wthme address'
      }
    } catch {
      # Keep the unacknowledged entries (with their ids) and retry later.
      # Ids stop duplicate entries for anything the server did save.
      Save-Queue -store $store
      $stamp = Get-Date -Format 'HH:mm:ss'
      Write-Host "[$stamp] Could not send: $($_.Exception.Message). Will try again." -ForegroundColor Yellow
      return @{ saved = $totalSaved; skipped = 0; sent = $totalSent; error = $true }
    }

    foreach ($entry in $chunkEntries) { $store.Remove($entry._key) }
    Save-Queue -store $store
    $totalSaved += [int]$savedValue
    $totalSent += $chunkEntries.Count

    if ($result.autoTracking -eq $false) {
      # Consent is off: the server dropped these entries on purpose, so they
      # are deleted here too, but say so once instead of failing silently.
      $consentOff = $true
      if (-not $script:ConsentOffWarned) {
        $script:ConsentOffWarned = $true
        $stamp = Get-Date -Format 'HH:mm:ss'
        Write-Host "[$stamp] Auto-tracking is off in Wthme, so this time is not recorded. Allow auto-tracking on the Learning page to record again." -ForegroundColor Yellow
      }
    } else {
      $script:ConsentOffWarned = $false
    }
  }

  if (-not $consentOff) {
    $stamp = Get-Date -Format 'HH:mm:ss'
    Write-Host "[$stamp] Sent $totalSent entries. Saved: $totalSaved." -ForegroundColor Green
  }
  return @{ saved = $totalSaved; skipped = 0; sent = $totalSent }
}

function Test-Paused {
  return (Test-Path $PauseFile)
}

# ----------------------------- simulation mode -----------------------------
# -SimulateFile reads JSON events and runs the same maths without Windows APIs:
#   [{ "at": 0, "process": "GTA5", "title": "GTA V", "idleMs": 0, "paused": false }, ...]
# "at" is seconds from the start. With -DryRun the entries that would be sent
# are printed as JSON { "entries": [...] }.

if ($SimulateFile) {
  $events = Get-Content -Path $SimulateFile -Raw -Encoding UTF8 | ConvertFrom-Json
  $base = [DateTime]::UtcNow
  $lastAt = 0.0
  $store = @{}
  foreach ($event in @($events)) {
    $at = [double]$event.at
    $delta = $at - $lastAt
    $lastAt = $at
    if ($delta -lt 0) { $delta = 0 }
    # A huge gap means the PC slept or the tracker stopped. Do not count it.
    if ($delta -gt ([Math]::Max($PollSeconds * 5, $IdleSeconds))) { $delta = 0 }
    $paused = [bool]$event.paused
    if (-not $paused) { $paused = (Test-Paused) }
    $idleMs = 0
    if ($null -ne $event.idleMs) { $idleMs = [double]$event.idleMs }
    if ($paused) { continue }
    $useTitles = [bool]$CollectTitles
    if ($null -ne $event.collectTitles) { $useTitles = [bool]$event.collectTitles }
    $info = Resolve-Activity -ProcessName ([string]$event.process) -Title ([string]$event.title) -UseTitles $useTitles
    if ($null -eq $info) { continue }
    # Gamepads do not reset the Windows idle timer, so a mapped game in
    # front is never idle-paused.
    if ($info.Kind -ne 'game' -and $idleMs -ge ($IdleSeconds * 1000)) { continue }
    $now = $base.AddSeconds($at)
    Add-Sample -info $info -delta $delta -now $now -store $store
    if ($event.flush -eq $true) {
      [void](Send-Pending -store $store)
    }
  }
  $ready = Get-SendableEntries -store $store -now $base.AddSeconds($lastAt)
  foreach ($entry in $ready) { $entry.Remove('_key') }
  $final = @{ entries = @($ready) }
  if ($DryRun) {
    $final | ConvertTo-Json -Depth 6 -Compress
  } else {
    [void](Send-Pending -store $store)
    $final | ConvertTo-Json -Depth 6 -Compress
  }
  exit 0
}

# ----------------------------- main loop -----------------------------

Load-Queue -store $pending

Write-Host ''
Write-Host 'Wthme PC tracker is running.' -ForegroundColor Green
Write-Host "Server: $Server"
Write-Host "It notes the app or game in front of you and sends the time every $FlushSeconds seconds."
Write-Host "Pause: create $PauseFile. Exclude apps: edit $ExcludeFile."
if (-not $CollectTitles) { Write-Host 'Window titles are not collected. Add -CollectTitles to include them.' }
Write-Host 'Close this window or press Ctrl+C to stop.'
Write-Host ''

$last = Get-Date
$lastFlush = $last
$startedAt = $last

while ($true) {
  Start-Sleep -Seconds $PollSeconds
  $now = Get-Date
  $delta = ($now - $last).TotalSeconds
  $last = $now
  # Sleep/wake or a long pause: never count the gap as tracked time.
  if ($delta -lt 0 -or $delta -gt ($PollSeconds * 5)) { $delta = 0 }

  $paused = Test-Paused
  $info = $null
  if (-not $paused) {
    try {
      $info = Get-WindowInfo
      if ($null -ne $info -and $info.Kind -ne 'game') {
        # Gamepads do not reset the Windows idle timer, so a mapped game in
        # front is never idle-paused; everything else pauses when idle.
        $idleMs = [WthmeWin]::IdleMilliseconds()
        if ($idleMs -ge ($IdleSeconds * 1000)) { $info = $null }
      }
    } catch {
      $info = $null
    }
  }

  if ($null -ne $info -and $delta -gt 0) {
    Add-Sample -info $info -delta $delta -now $now -store $pending
  }

  if (($now - $lastFlush).TotalSeconds -ge $FlushSeconds) {
    $lastFlush = $now
    if (Test-Path $QueueFile) {
      [void](Send-Pending -store $pending)
    } elseif ($pending.Count -gt 0) {
      [void](Send-Pending -store $pending)
    } else {
      Save-Queue -store $pending
    }
  }

  if ($RunSeconds -gt 0 -and (($now - $startedAt).TotalSeconds -ge $RunSeconds)) { break }
}

[void](Send-Pending -store $pending)
Write-Host 'Wthme PC tracker stopped.' -ForegroundColor Cyan

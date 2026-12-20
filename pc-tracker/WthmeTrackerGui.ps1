# Small setup window for the Wthme PC tracker.
# The tracking itself still runs in tracker.ps1 so the privacy rules stay in
# one place. This window only saves settings and starts or stops that script.

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$ConfigPath = Join-Path $Here 'config.json'
$PausePath = Join-Path $Here 'pause.flag'
$TrackerPath = Join-Path $Here 'tracker.ps1'
$script:TrackerProcess = $null

function Protect-Token([string]$plain) {
  $secure = ConvertTo-SecureString $plain -AsPlainText -Force
  return ConvertFrom-SecureString $secure
}

$form = New-Object System.Windows.Forms.Form
$form.Text = 'Wthme PC tracker'
$form.Size = New-Object System.Drawing.Size(460, 360)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false

$title = New-Object System.Windows.Forms.Label
$title.Text = 'Track study apps and games in Wthme'
$title.Font = New-Object System.Drawing.Font('Segoe UI', 13, [System.Drawing.FontStyle]::Bold)
$title.Location = New-Object System.Drawing.Point(20, 18)
$title.Size = New-Object System.Drawing.Size(400, 28)
$form.Controls.Add($title)

$note = New-Object System.Windows.Forms.Label
$note.Text = 'Only the active app or game name is sent. Window titles stay off unless you enable them in config.json.'
$note.Location = New-Object System.Drawing.Point(20, 50)
$note.Size = New-Object System.Drawing.Size(400, 36)
$form.Controls.Add($note)

$serverLabel = New-Object System.Windows.Forms.Label
$serverLabel.Text = 'Wthme address'
$serverLabel.Location = New-Object System.Drawing.Point(20, 96)
$serverLabel.Size = New-Object System.Drawing.Size(400, 20)
$form.Controls.Add($serverLabel)

$serverBox = New-Object System.Windows.Forms.TextBox
$serverBox.Text = 'http://127.0.0.1:8787'
$serverBox.Location = New-Object System.Drawing.Point(20, 118)
$serverBox.Size = New-Object System.Drawing.Size(400, 26)
$form.Controls.Add($serverBox)

$tokenLabel = New-Object System.Windows.Forms.Label
$tokenLabel.Text = 'Tracker token from Wthme -> Learning'
$tokenLabel.Location = New-Object System.Drawing.Point(20, 154)
$tokenLabel.Size = New-Object System.Drawing.Size(400, 20)
$form.Controls.Add($tokenLabel)

$tokenBox = New-Object System.Windows.Forms.TextBox
$tokenBox.UseSystemPasswordChar = $true
$tokenBox.Location = New-Object System.Drawing.Point(20, 176)
$tokenBox.Size = New-Object System.Drawing.Size(400, 26)
$form.Controls.Add($tokenBox)

if (Test-Path $ConfigPath) {
  try {
    $config = Get-Content -Path $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($config.serverUrl) { $serverBox.Text = [string]$config.serverUrl }
    if ($config.tokenProtected) { $tokenBox.Text = 'saved-token-is-protected' }
  } catch {}
}

$status = New-Object System.Windows.Forms.Label
$status.Text = if (Test-Path $PausePath) { 'Tracking is paused.' } else { 'Ready.' }
$status.Location = New-Object System.Drawing.Point(20, 292)
$status.Size = New-Object System.Drawing.Size(400, 22)
$form.Controls.Add($status)

$saveButton = New-Object System.Windows.Forms.Button
$saveButton.Text = 'Save settings'
$saveButton.Location = New-Object System.Drawing.Point(20, 218)
$saveButton.Size = New-Object System.Drawing.Size(120, 34)
$saveButton.Add_Click({
  $server = $serverBox.Text.Trim().TrimEnd('/')
  $token = $tokenBox.Text.Trim()
  if ($server -notmatch '^https?://') {
    $status.Text = 'The Wthme address must start with http:// or https://'
    return
  }
  # Re-read config.json so settings this window does not edit
  # (collectTitles, excludeApps, anything else) survive a save.
  $existing = $null
  if (Test-Path $ConfigPath) {
    try { $existing = Get-Content -Path $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $existing = $null }
    if ($existing -and $existing -isnot [PSCustomObject]) { $existing = $null }
  }
  $tokenProtected = $null
  if ($token -eq 'saved-token-is-protected') {
    # The placeholder only means "keep the saved token", so an edited
    # address is saved with the existing token. If config.json was deleted
    # there is no saved token, and the placeholder itself must never be
    # saved as one.
    if ($existing -and $existing.tokenProtected) {
      $tokenProtected = [string]$existing.tokenProtected
    } else {
      $status.Text = 'Paste the full tracker token first.'
      return
    }
  } elseif ($token.Length -lt 16) {
    $status.Text = 'Paste the full tracker token first.'
    return
  } else {
    $tokenProtected = Protect-Token $token
  }
  $saved = [ordered]@{
    serverUrl = $server
    tokenProtected = $tokenProtected
  }
  if ($existing) {
    foreach ($property in $existing.PSObject.Properties) {
      # serverUrl/tokenProtected are set above; a legacy plain token is
      # dropped now that the protected form is saved.
      if ($property.Name -eq 'serverUrl' -or $property.Name -eq 'tokenProtected' -or $property.Name -eq 'token') { continue }
      $saved[$property.Name] = $property.Value
    }
  }
  $saved | ConvertTo-Json -Depth 10 | Set-Content -Path $ConfigPath -Encoding UTF8
  $tokenBox.Text = 'saved-token-is-protected'
  $status.Text = 'Saved. The token is protected for this Windows user.'
})
$form.Controls.Add($saveButton)

$startButton = New-Object System.Windows.Forms.Button
$startButton.Text = 'Start tracking'
$startButton.Location = New-Object System.Drawing.Point(155, 218)
$startButton.Size = New-Object System.Drawing.Size(120, 34)
$startButton.Add_Click({
  if ($script:TrackerProcess -and -not $script:TrackerProcess.HasExited) {
    $status.Text = 'Tracker is already running.'
    return
  }
  if (-not (Test-Path $ConfigPath)) {
    $status.Text = 'Save your settings first.'
    return
  }
  Remove-Item $PausePath -Force -ErrorAction SilentlyContinue
  $arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$TrackerPath`""
  $script:TrackerProcess = Start-Process powershell.exe -ArgumentList $arguments -PassThru
  $status.Text = 'Tracker started in its own window.'
})
$form.Controls.Add($startButton)

$pauseButton = New-Object System.Windows.Forms.Button
$pauseButton.Text = 'Pause / resume'
$pauseButton.Location = New-Object System.Drawing.Point(290, 218)
$pauseButton.Size = New-Object System.Drawing.Size(130, 34)
$pauseButton.Add_Click({
  if (Test-Path $PausePath) {
    Remove-Item $PausePath -Force
    $status.Text = 'Tracking resumed.'
  } else {
    New-Item -ItemType File -Path $PausePath -Force | Out-Null
    $status.Text = 'Tracking paused. Nothing is recorded while paused.'
  }
})
$form.Controls.Add($pauseButton)

$folderButton = New-Object System.Windows.Forms.Button
$folderButton.Text = 'Open tracker folder'
$folderButton.Location = New-Object System.Drawing.Point(20, 258)
$folderButton.Size = New-Object System.Drawing.Size(150, 28)
$folderButton.Add_Click({ Start-Process explorer.exe $Here })
$form.Controls.Add($folderButton)

[void]$form.ShowDialog()

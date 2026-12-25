# EnvKit Environment Tool (Windows) - GUI + CLI
# GUI: double-click start-envkit-tool.bat (or run this ps1)
# CLI examples:
#   powershell -ExecutionPolicy Bypass -File envkit-tool.ps1 -Cli -CheckAll
#   powershell -ExecutionPolicy Bypass -File envkit-tool.ps1 -Cli -Check "go,node,postgres"
#   powershell -ExecutionPolicy Bypass -File envkit-tool.ps1 -Cli -Install "jq,ripgrep"
#   powershell -ExecutionPolicy Bypass -File envkit-tool.ps1 -Cli -InstallMissing

param(
    [switch]$Cli,
    [switch]$CheckAll,
    [string]$Check = '',
    [string]$Install = '',
    [switch]$InstallMissing,
    [string]$ProjectDir = '',
    [switch]$Elevated
)

$ErrorActionPreference = 'Continue'
$libPath = Join-Path $PSScriptRoot 'envkit-lib.ps1'
if (-not (Test-Path $libPath)) {
    Write-Host "找不到库文件: $libPath" -ForegroundColor Red
    exit 1
}
. $libPath

function Normalize-EnvKitToolIds {
    param([string]$Text)
    $map = @{ 'nodejs'='node'; 'npm'='node'; 'postgresql'='postgres'; 'psql'='postgres'; 'python3'='python'; 'ripgrep'='rg'; 'chromium'='playwright'; 'pw'='playwright'; 'docker-desktop'='docker' }
    $out = @()
    if ([string]::IsNullOrWhiteSpace($Text)) { return $out }
    foreach ($part in ($Text -split '[,;\s]+')) {
        $p = $part.Trim().ToLowerInvariant()
        if ($p -eq '') { continue }
        if ($map.ContainsKey($p)) { $p = $map[$p] }
        $def = Get-EnvKitToolDef -Id $p
        if ($null -ne $def -and ($out -notcontains $p)) { $out += $p }
    }
    return $out
}

function Test-EnvKitAdmin {
    try {
        $id = [Security.Principal.WindowsIdentity]::GetCurrent()
        $p = New-Object Security.Principal.WindowsPrincipal($id)
        return $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    } catch { return $false }
}

function Refresh-EnvKitPath {
    try {
        $m = [Environment]::GetEnvironmentVariable('Path','Machine')
        $u = [Environment]::GetEnvironmentVariable('Path','User')
        $parts = @()
        if ($m) { $parts += $m }
        if ($u) { $parts += $u }
        $current = $env:Path
        if ($current) { $parts += $current }
        $extra = @(
            'C:\Program Files\Go\bin',
            'C:\Program Files\nodejs',
            'C:\Program Files\PostgreSQL\16\bin',
            'C:\Program Files\PostgreSQL\17\bin',
            'C:\Program Files\PostgreSQL\15\bin',
            'C:\Program Files\Git\cmd',
            'C:\Program Files (x86)\Nmap',
            'C:\Program Files\Nmap'
        )
        foreach ($e in $extra) { if (Test-Path $e) { $parts = @($e) + $parts } }
        $env:Path = ($parts | Where-Object { $_ -and $_.Trim() -ne '' } | Select-Object -Unique) -join ';'
    } catch { }
}

Refresh-EnvKitPath

# ============================================================
# CLI mode
# ============================================================
if ($Cli) {
    $defs = Get-EnvKitToolDefs
    $allIds = Get-EnvKitToolIds
    $didSomething = $false
    if ($CheckAll -or -not [string]::IsNullOrWhiteSpace($Check)) {
        $ids = @()
        if ($CheckAll) { $ids = $allIds } else { $ids = Normalize-EnvKitToolIds $Check }
        if ($ids.Count -eq 0) { Write-Host '没有可检查的工具 id'; exit 1 }
        $fail = 0; $warn = 0; $pass = 0
        Write-Host '================ EnvKit tool check ================'
        foreach ($id in $ids) {
            $r = Test-EnvKitTool -Id $id
            $color = 'Green'
            if ($r.Level -eq 'FAIL') { $color = 'Red'; $fail++ }
            elseif ($r.Level -eq 'WARN') { $color = 'Yellow'; $warn++ }
            else { $pass++ }
            Write-Host ("[{0}] {1}: {2}" -f $r.Level, $r.Name, $r.Detail) -ForegroundColor $color
        }
        Write-Host ("SUMMARY: PASS={0} WARN={1} FAIL={2}" -f $pass, $warn, $fail)
        $didSomething = $true
        if ($fail -gt 0) { exit 1 } else { exit 0 }
    }
    if (-not [string]::IsNullOrWhiteSpace($Install)) {
        $ids = Normalize-EnvKitToolIds $Install
        if ($ids.Count -eq 0) { Write-Host '没有可安装的工具 id'; exit 1 }
        $failed = 0
        foreach ($id in $ids) {
            $logger = { param($s) Write-Host $s }
            $ok = Install-EnvKitTool -Id $id -Log $logger
            if (-not $ok) { $failed++ }
        }
        Write-Host ("INSTALL SUMMARY: failed={0}" -f $failed)
        $didSomething = $true
        if ($failed -gt 0) { exit 1 } else { exit 0 }
    }
    if ($InstallMissing) {
        $missing = @()
        foreach ($id in $allIds) {
            $r = Test-EnvKitTool -Id $id
            if (-not $r.Ok) { $missing += $id }
        }
        if ($missing.Count -eq 0) { Write-Host '所有工具均已安装'; exit 0 }
        Write-Host ("将安装缺失工具: " + ($missing -join ', '))
        $failed = 0
        foreach ($id in $missing) {
            $logger = { param($s) Write-Host $s }
            $ok = Install-EnvKitTool -Id $id -Log $logger
            if (-not $ok) { $failed++ }
        }
        Write-Host ("INSTALL-MISSING SUMMARY: failed={0}" -f $failed)
        exit 0
    }
    if (-not $didSomething) {
        Write-Host '用法:'
        Write-Host '  envkit-tool.ps1 -Cli -CheckAll'
        Write-Host '  envkit-tool.ps1 -Cli -Check "go,node,postgres,git,python,rg,jq,curl,nmap,playwright,docker"'
        Write-Host '  envkit-tool.ps1 -Cli -Install "jq,ripgrep"'
        Write-Host '  envkit-tool.ps1 -Cli -InstallMissing'
    }
    exit 0
}

# ============================================================
# GUI mode
# ============================================================
if (-not (Test-EnvKitAdmin)) {
    # Relaunch elevated so winget / PostgreSQL installer UAC works once.
    try {
        $argLine = '-NoProfile -ExecutionPolicy Bypass -File "' + $PSCommandPath + '" -Elevated'
        Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList $argLine
        exit 0
    } catch {
        # User declined UAC: continue without elevation (checks still work)
    }
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$defs = Get-EnvKitToolDefs
$allIds = Get-EnvKitToolIds

$form = New-Object System.Windows.Forms.Form
$form.Text = 'EnvKit 环境检查与安装工具 (Windows)'
$form.Size = New-Object System.Drawing.Size(1040, 760)
$form.MinimumSize = New-Object System.Drawing.Size(860, 600)
$form.StartPosition = 'CenterScreen'
$form.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 9)

$root = New-Object System.Windows.Forms.TableLayoutPanel
$root.Dock = 'Fill'
$root.ColumnCount = 1
$root.RowCount = 4
$root.RowStyles.Add((New-Object System.Windows.Forms.RowStyle([System.Windows.Forms.SizeType]::AutoSize))) | Out-Null
$root.RowStyles.Add((New-Object System.Windows.Forms.RowStyle([System.Windows.Forms.SizeType]::Absolute, 250))) | Out-Null
$root.RowStyles.Add((New-Object System.Windows.Forms.RowStyle([System.Windows.Forms.SizeType]::Percent, 100))) | Out-Null
$root.RowStyles.Add((New-Object System.Windows.Forms.RowStyle([System.Windows.Forms.SizeType]::Absolute, 26))) | Out-Null
$form.Controls.Add($root)

# ---- toolbar ----
$bar = New-Object System.Windows.Forms.FlowLayoutPanel
$bar.Dock = 'Fill'
$bar.AutoSize = $true
$bar.Padding = New-Object System.Windows.Forms.Padding(8, 8, 8, 4)
$bar.WrapContents = $true
$root.Controls.Add($bar, 0, 0)

function New-ToolButton {
    param([string]$Text, [int]$Width = 108)
    $b = New-Object System.Windows.Forms.Button
    $b.Text = $Text
    $b.Width = $Width
    $b.Height = 30
    $b.Margin = New-Object System.Windows.Forms.Padding(3)
    return $b
}

$btnAll      = New-ToolButton '全选' 72
$btnNone     = New-ToolButton '清空' 72
$btnSelBad   = New-ToolButton '仅选未安装' 100
$btnCheckSel = New-ToolButton '检查选中' 96
$btnCheckAll = New-ToolButton '一键检查全部' 112
$btnInstallSel = New-ToolButton '安装选中' 96
$btnInstallMissing = New-ToolButton '一键安装缺失' 112
foreach ($b in @($btnAll,$btnNone,$btnSelBad,$btnCheckSel,$btnCheckAll,$btnInstallSel,$btnInstallMissing)) { $bar.Controls.Add($b) }

# ---- tool checklist ----
$listBox = New-Object System.Windows.Forms.CheckedListBox
$listBox.Dock = 'Fill'
$listBox.CheckOnClick = $true
$listBox.IntegralHeight = $false
$listBox.HorizontalScrollbar = $true
$listBox.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 9.5)
$listBox.Margin = New-Object System.Windows.Forms.Padding(8, 4, 8, 4)
$i = 1
foreach ($t in $defs) {
    $tag = $t.Category
    if ($t.Required) { $tag = $tag + ' *必需' }
    $line = ('{0,2}. [{1}] {2}  —  {3}' -f $i, $tag, $t.Name, $t.Desc)
    $listBox.Items.Add($line) | Out-Null
    $i++
}
$root.Controls.Add($listBox, 0, 1)

# ---- log output ----
$logBox = New-Object System.Windows.Forms.TextBox
$logBox.Dock = 'Fill'
$logBox.Multiline = $true
$logBox.ReadOnly = $true
$logBox.ScrollBars = 'Vertical'
$logBox.Font = New-Object System.Drawing.Font('Consolas', 9.5)
$logBox.BackColor = [System.Drawing.Color]::FromArgb(250, 250, 252)
$logBox.Margin = New-Object System.Windows.Forms.Padding(8, 4, 8, 4)
$root.Controls.Add($logBox, 0, 2)

$statusLabel = New-Object System.Windows.Forms.Label
$statusLabel.Dock = 'Fill'
$statusLabel.TextAlign = 'MiddleLeft'
$statusLabel.Padding = New-Object System.Windows.Forms.Padding(8, 0, 8, 0)
$statusLabel.Text = '就绪：勾选工具后点「检查选中」或「一键检查全部」；安装选中工具会调用 winget（需要管理员权限，当前' + $(if (Test-EnvKitAdmin) { '已提权' } else { '未提权（检查可用，安装建议以管理员运行）' }) + '）。'
$root.Controls.Add($statusLabel, 0, 3)

$script:LastStatus = @{}
$script:Job = $null
$script:Timer = $null
$script:LogPath = ''
$script:LogOffset = 0
$script:CurrentInstallIds = @()
$script:ActionButtons = @($btnAll,$btnNone,$btnSelBad,$btnCheckSel,$btnCheckAll,$btnInstallSel,$btnInstallMissing)

function Append-Log {
    param([string]$Text)
    if ($null -eq $Text) { return }
    $logBox.AppendText($Text + "`r`n")
    $logBox.SelectionStart = $logBox.TextLength
    $logBox.ScrollToCaret()
    [System.Windows.Forms.Application]::DoEvents()
}

function Set-ButtonsEnabled {
    param([bool]$Enabled)
    foreach ($b in $script:ActionButtons) { $b.Enabled = $Enabled }
}

function Get-CheckedIds {
    $ids = @()
    for ($idx = 0; $idx -lt $listBox.Items.Count; $idx++) {
        if ($listBox.GetItemChecked($idx)) { $ids += $allIds[$idx] }
    }
    return $ids
}

function Set-CheckedIds {
    param([string[]]$Ids)
    for ($idx = 0; $idx -lt $allIds.Count; $idx++) {
        $listBox.SetItemChecked($idx, ($Ids -contains $allIds[$idx]))
    }
}

function Invoke-GuiCheck {
    param([string[]]$Ids)
    if ($Ids.Count -eq 0) { Append-Log '没有勾选任何工具。'; return }
    Refresh-EnvKitPath
    Append-Log ('================ 检查开始 (' + (Get-Date -Format 'HH:mm:ss') + ') ================')
    $pass = 0; $warn = 0; $fail = 0
    foreach ($id in $Ids) {
        $r = Test-EnvKitTool -Id $id
        $script:LastStatus[$id] = $r
        if ($r.Level -eq 'OK') { $pass++ } elseif ($r.Level -eq 'FAIL') { $fail++ } else { $warn++ }
        Append-Log ("[{0}] {1}: {2}" -f $r.Level, $r.Name, $r.Detail)
    }
    $summary = "检查完成：PASS=$pass WARN=$warn FAIL=$fail"
    Append-Log ('================ ' + $summary + ' ================')
    $statusLabel.Text = $summary
}

function Read-JobLog {
    if (-not (Test-Path $script:LogPath)) { return }
    try {
        $fs = [System.IO.File]::Open($script:LogPath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
        $sr = New-Object System.IO.StreamReader($fs, [System.Text.Encoding]::UTF8)
        $all = $sr.ReadToEnd()
        $sr.Close(); $fs.Close()
        if ($all.Length -gt $script:LogOffset) {
            $newText = $all.Substring($script:LogOffset)
            $script:LogOffset = $all.Length
            $logBox.AppendText($newText)
            $logBox.SelectionStart = $logBox.TextLength
            $logBox.ScrollToCaret()
        }
    } catch { }
}

function Start-InstallJob {
    param([string[]]$Ids)
    if ($null -ne $script:Job) { Append-Log '已有安装任务在执行，请稍候…'; return }
    if ($Ids.Count -eq 0) { Append-Log '没有勾选任何工具。'; return }
    if (-not (Test-EnvKitAdmin)) {
        [System.Windows.Forms.MessageBox]::Show('安装工具需要管理员权限。请关闭后右键「以管理员身份运行」，或在启动时允许 UAC 提权。', '需要管理员权限', 'OK', 'Warning') | Out-Null
        return
    }
    $script:CurrentInstallIds = $Ids
    $script:LogPath = Join-Path ([System.IO.Path]::GetTempPath()) ('envkit-tool-' + [guid]::NewGuid().ToString('N') + '.log')
    $script:LogOffset = 0
    $idText = $Ids -join ','
    $script:Job = Start-Job -ArgumentList $libPath, $idText, $script:LogPath -ScriptBlock {
        param($lib, $idText, $logPath)
        . $lib
        $logger = { param($line) Add-Content -Path $logPath -Value ([string]$line) -Encoding UTF8 }
        foreach ($id in ($idText -split ',')) {
            try { $ok = Install-EnvKitTool -Id $id -Log $logger } catch { & $logger ("异常: " + $_.Exception.Message); $ok = $false }
        }
    }
    Set-ButtonsEnabled $false
    $statusLabel.Text = ('正在安装 {0} 个工具：{1}（请耐心等待，winget/安装器可能耗时数分钟）' -f $Ids.Count, ($Ids -join ', '))
    Append-Log ('================ 安装开始 (' + (Get-Date -Format 'HH:mm:ss') + ') ================')
    $script:Timer = New-Object System.Windows.Forms.Timer
    $script:Timer.Interval = 400
    $script:Timer.Add_Tick({
        Read-JobLog
        if ($null -eq $script:Job) { $script:Timer.Stop(); return }
        $state = $script:Job.State
        if ($state -eq 'Completed' -or $state -eq 'Failed' -or $state -eq 'Stopped') {
            $script:Timer.Stop()
            Start-Sleep -Milliseconds 150
            Read-JobLog
            $installed = $script:CurrentInstallIds
            try { Receive-Job -Job $script:Job -ErrorAction SilentlyContinue | Out-Null } catch { }
            try { Remove-Job -Job $script:Job -Force -ErrorAction SilentlyContinue } catch { }
            if ($script:LogPath -and (Test-Path $script:LogPath)) { Remove-Item $script:LogPath -Force -ErrorAction SilentlyContinue }
            $script:Job = $null
            $script:LogPath = ''
            Append-Log ('================ 安装任务结束 (' + (Get-Date -Format 'HH:mm:ss') + ') ================')
            Set-ButtonsEnabled $true
            # refresh PATH and re-check the tools involved
            Refresh-EnvKitPath
            Invoke-GuiCheck $installed
        }
    })
    $script:Timer.Start()
}

# ---- button handlers ----
$btnAll.Add_Click({
    for ($idx = 0; $idx -lt $listBox.Items.Count; $idx++) { $listBox.SetItemChecked($idx, $true) }
})
$btnNone.Add_Click({
    for ($idx = 0; $idx -lt $listBox.Items.Count; $idx++) { $listBox.SetItemChecked($idx, $false) }
})
$btnSelBad.Add_Click({
    if ($script:LastStatus.Count -eq 0) { Invoke-GuiCheck $allIds }
    $missing = @()
    foreach ($id in $allIds) {
        if ($script:LastStatus.ContainsKey($id)) {
            if (-not $script:LastStatus[$id].Ok) { $missing += $id }
        } else { $missing += $id }
    }
    Set-CheckedIds $missing
    $statusLabel.Text = ('已勾选 {0} 个未安装/异常项。' -f $missing.Count)
})
$btnCheckSel.Add_Click({
    if ($null -ne $script:Job) { Append-Log '安装任务执行中，请等待结束后再检查。'; return }
    Invoke-GuiCheck (Get-CheckedIds)
})
$btnCheckAll.Add_Click({
    if ($null -ne $script:Job) { Append-Log '安装任务执行中，请等待结束后再检查。'; return }
    Set-CheckedIds $allIds
    Invoke-GuiCheck $allIds
})
$btnInstallSel.Add_Click({
    if ($null -ne $script:Job) { Append-Log '已有安装任务在执行。'; return }
    $ids = Get-CheckedIds
    if ($ids.Count -eq 0) { Append-Log '请先勾选要安装的工具。'; return }
    $msg = "将安装以下工具（winget 静默安装，可能需要数分钟）：`r`n`r`n" + (($ids | ForEach-Object { '  - ' + (Get-EnvKitToolDef -Id $_).Name }) -join "`r`n") + "`r`n`r`nPostgreSQL 无人值守安装会把 postgres 超级用户密码设为 EnvKitPg_2026。是否继续？"
    $ans = [System.Windows.Forms.MessageBox]::Show($msg, '确认安装', 'YesNo', 'Question')
    if ($ans -eq 'Yes') { Start-InstallJob $ids }
})
$btnInstallMissing.Add_Click({
    if ($null -ne $script:Job) { Append-Log '已有安装任务在执行。'; return }
    if ($script:LastStatus.Count -eq 0) { Invoke-GuiCheck $allIds }
    $missing = @()
    foreach ($id in $allIds) {
        if (-not $script:LastStatus.ContainsKey($id) -or -not $script:LastStatus[$id].Ok) { $missing += $id }
    }
    if ($missing.Count -eq 0) {
        Append-Log '未发现缺失工具，无需安装。'
        [System.Windows.Forms.MessageBox]::Show('所有工具均已安装。', '提示', 'OK', 'Information') | Out-Null
        return
    }
    Set-CheckedIds $missing
    $names = ($missing | ForEach-Object { (Get-EnvKitToolDef -Id $_).Name }) -join '、'
    $msg = "检测到 " + $missing.Count + " 个未安装/异常项：`r`n`r`n" + $names + "`r`n`r`n将通过 winget 静默安装（可选工具也会安装），是否继续？"
    $ans = [System.Windows.Forms.MessageBox]::Show($msg, '一键安装缺失', 'YesNo', 'Question')
    if ($ans -eq 'Yes') { Start-InstallJob $missing }
})

$form.Add_Shown({
    Append-Log 'EnvKit 环境工具已启动。请勾选工具后点击「检查选中」/「一键检查全部」；安装请点击「安装选中」/「一键安装缺失」。'
    $statusLabel.Text = '就绪 - 共 ' + $defs.Count + ' 个工具项；安装将调用 winget（Go/PostgreSQL 等耗时较长，请耐心等待）。'
})

$form.Add_FormClosing({
    try { if ($null -ne $script:Timer) { $script:Timer.Stop(); $script:Timer.Dispose() } } catch { }
    try { if ($null -ne $script:Job) { Stop-Job -Job $script:Job -ErrorAction SilentlyContinue; Remove-Job -Job $script:Job -Force -ErrorAction SilentlyContinue } } catch { }
})

[void]$form.ShowDialog()

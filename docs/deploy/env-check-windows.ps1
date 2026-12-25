# ARTEX environment check script for Windows (PowerShell 5.1+ compatible)
# Usage:  powershell -ExecutionPolicy Bypass -File .\env-check-windows.ps1 [-ProjectDir "E:\path\to\artex"]
# Exit:   0 = no FAIL (WARN allowed), 1 = at least one FAIL
param(
    [string]$ProjectDir = (Get-Location).Path
)

$script:Pass = 0
$script:Warn = 0
$script:Fail = 0

function Write-Ok   { param([string]$m) $script:Pass++; Write-Host "[ OK ] $m" -ForegroundColor Green }
function Write-Warn { param([string]$m) $script:Warn++; Write-Host "[WARN] $m" -ForegroundColor Yellow }
function Write-Fail { param([string]$m) $script:Fail++; Write-Host "[FAIL] $m" -ForegroundColor Red }
function Write-Info { param([string]$m) Write-Host "[INFO] $m" -ForegroundColor Cyan }

function Get-CmdPath {
    param([string]$Name)
    $c = Get-Command $Name -ErrorAction SilentlyContinue
    if ($null -eq $c) { return $null }
    return $c.Source
}

function Test-VersionGE {
    param([string]$Actual, [string]$Required)
    $a = $Actual.TrimStart('v','V')
    $r = $Required.TrimStart('v','V')
    try { return ([version]$a -ge [version]$r) } catch { return $false }
}

Write-Host "============================================================"
Write-Host " ARTEX environment check (Windows)"
Write-Host " Project dir : $ProjectDir"
Write-Host " Date        : $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
Write-Host "============================================================"

# ---------- OS / hardware ----------
Write-Info "---- OS & hardware ----"
$os = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue
if ($null -ne $os) {
    Write-Info ("OS: " + $os.Caption + " " + $os.Version + " (" + $os.OSArchitecture + ")")
    if ($os.OSArchitecture -match '64') { Write-Ok "64-bit OS" } else { Write-Fail "32-bit OS is not supported by release builds" }
    $memGB = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
    if ($memGB -ge 4) { Write-Ok "Memory: $memGB GB (>=4 GB)" } else { Write-Warn "Memory: $memGB GB (<4 GB; 8 GB+ recommended)" }
} else {
    Write-Warn "Could not query OS information"
}
$cpu = Get-CimInstance Win32_Processor -ErrorAction SilentlyContinue | Select-Object -First 1
if ($null -ne $cpu) {
    if ($cpu.NumberOfLogicalProcessors -ge 2) { Write-Ok ("CPU logical cores: " + $cpu.NumberOfLogicalProcessors) }
    else { Write-Warn ("CPU logical cores: " + $cpu.NumberOfLogicalProcessors) }
}
if (Test-Path $ProjectDir) {
    $driveLetter = (Resolve-Path $ProjectDir).Path.Substring(0,1)
    $drive = Get-PSDrive -Name $driveLetter -ErrorAction SilentlyContinue
    if ($null -ne $drive) {
        $freeGB = [math]::Round($drive.Free / 1GB, 1)
        if ($freeGB -ge 10) { Write-Ok "Disk free on ${driveLetter}: $freeGB GB (>=10 GB)" }
        else { Write-Warn "Disk free on ${driveLetter}: $freeGB GB (<10 GB recommended)" }
    }
} else {
    Write-Warn "Project dir not found: $ProjectDir"
}

$isAdmin = $false
try {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    $p = New-Object Security.Principal.WindowsPrincipal($id)
    $isAdmin = $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
} catch { }
if ($isAdmin) { Write-Ok "Running as Administrator" } else { Write-Warn "Not elevated; installing software via winget/installer may trigger UAC prompts" }

# ---------- required toolchain ----------
Write-Info "---- Build toolchain (required for source build; skip if using Docker/release binary) ----"
$goPath = Get-CmdPath 'go'
if ($null -eq $goPath) {
    # Go MSI default location may not be in current PATH yet
    if (Test-Path 'C:\Program Files\Go\bin\go.exe') {
        $goPath = 'C:\Program Files\Go\bin\go.exe'
        Write-Warn "go.exe exists at C:\Program Files\Go\bin but is not in PATH; reopen terminal or add it to PATH"
    }
}
if ($null -ne $goPath) {
    $goOut = & $goPath version 2>$null
    if ($goOut -match 'go([0-9]+\.[0-9]+(\.[0-9]+)?)') {
        $gv = $Matches[1]
        if (Test-VersionGE $gv '1.26.3') { Write-Ok "Go $gv ($goPath)" }
        else { Write-Fail "Go $gv is too old; require >= 1.26.3 (winget install --id GoLang.Go -e)" }
    } else { Write-Warn "go found but version could not be parsed: $goOut" }
} else {
    Write-Fail "Go not found; require >= 1.26.3 (winget install --id GoLang.Go -e --accept-package-agreements --accept-source-agreements)"
}

$nodePath = Get-CmdPath 'node'
if ($null -ne $nodePath) {
    $nv = (& $nodePath -v 2>$null).TrimStart('v')
    $major = 0
    if ($nv -match '^([0-9]+)') { $major = [int]$Matches[1] }
    if ($major -ge 20) { Write-Ok "Node.js v$nv ($nodePath)" } else { Write-Fail "Node.js v$nv is too old; require >= 20 (winget install --id OpenJS.NodeJS.LTS -e)" }
} else {
    Write-Fail "Node.js not found; require >= 20 (winget install --id OpenJS.NodeJS.LTS -e)"
}
$npmPath = Get-CmdPath 'npm'
if ($null -ne $npmPath) {
    $npmv = (& npm -v 2>$null)
    Write-Ok "npm $npmv ($npmPath)"
} else {
    Write-Fail "npm not found; require Node.js >= 20 with npm"
}

# ---------- PostgreSQL ----------
Write-Info "---- PostgreSQL (required runtime) ----"
$psqlPath = Get-CmdPath 'psql'
if ($null -eq $psqlPath) {
    $candidates = @(
        'C:\Program Files\PostgreSQL\16\bin\psql.exe',
        'C:\Program Files\PostgreSQL\17\bin\psql.exe',
        'C:\Program Files\PostgreSQL\18\bin\psql.exe',
        'C:\Program Files\PostgreSQL\15\bin\psql.exe'
    )
    foreach ($c in $candidates) {
        if (Test-Path $c) { $psqlPath = $c; break }
    }
    if ($null -ne $psqlPath) { Write-Warn "psql.exe exists at $psqlPath but is not in PATH; add its bin directory to PATH" }
}
if ($null -ne $psqlPath) {
    $pv = (& $psqlPath --version 2>$null)
    Write-Ok "psql: $pv ($psqlPath)"
} else {
    Write-Fail "psql not found; install PostgreSQL 16 (winget install --id PostgreSQL.PostgreSQL.16 -e)"
}

$pgSvc = Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'postgres' -or $_.DisplayName -match 'postgres' } | Select-Object -First 1
if ($null -ne $pgSvc) {
    if ($pgSvc.Status -eq 'Running') { Write-Ok ("PostgreSQL service: " + $pgSvc.Name + " (Running)") }
    else { Write-Warn ("PostgreSQL service: " + $pgSvc.Name + " (" + $pgSvc.Status + "); start it: Start-Service " + $pgSvc.Name) }
} else {
    Write-Warn "No PostgreSQL Windows service found (may use remote DB or Docker)"
}

$listen5432 = $false
$ns5432 = netstat -ano 2>$null | Select-String -Pattern ':5432\s'
if ($null -ne $ns5432) {
    foreach ($line in $ns5432) { if ($line -match 'LISTENING') { $listen5432 = $true } }
}
if ($listen5432) { Write-Ok "Port 5432 is listening" } else { Write-Warn "Port 5432 is not listening locally (remote DB / different port?)" }

# ---------- helpful runtime tools ----------
Write-Info "---- Runtime tools (recommended for Agent tools / skills) ----"
$optTools = @(
    @{ n='git';    hint='winget install --id Git.Git -e' },
    @{ n='curl';   hint='built into Windows 10/11' },
    @{ n='python'; hint='winget install --id Python.Python.3.12 -e' },
    @{ n='rg';     hint='winget install --id BurntSushi.ripgrep.MSVC -e' },
    @{ n='jq';     hint='winget install --id jqlang.jq -e' },
    @{ n='nmap';   hint='winget install --id Insecure.Nmap -e' },
    @{ n='winget'; hint='App Installer from Microsoft Store' }
)
foreach ($t in $optTools) {
    $p = Get-CmdPath $t.n
    if ($null -ne $p) { Write-Ok ("found: " + $t.n) }
    else { Write-Warn ("missing optional tool: " + $t.n + " (install: " + $t.hint + ")") }
}
$pw = Get-CmdPath 'playwright-cli'
if ($null -ne $pw) { Write-Ok "playwright-cli available" }
else { Write-Warn "playwright-cli not found (optional; npm i -g @playwright/mcp@latest @playwright/cli@latest playwright@latest)" }

# ---------- Docker (optional) ----------
Write-Info "---- Docker (optional deployment mode) ----"
$dockerPath = Get-CmdPath 'docker'
if ($null -ne $dockerPath) {
    Write-Ok ("docker: " + (& docker --version 2>$null))
    $compose = & docker compose version 2>$null
    if ($LASTEXITCODE -eq 0) { Write-Ok "docker compose plugin available" } else { Write-Warn "docker compose plugin not found" }
} else {
    Write-Warn "docker not found (Docker Desktop requires WSL2; optional)"
}

# ---------- project files & config ----------
Write-Info "---- Project & config ----"
if ((Test-Path (Join-Path $ProjectDir 'go.mod')) -and (Test-Path (Join-Path $ProjectDir 'web'))) {
    Write-Ok "ARTEX source tree detected ($ProjectDir)"
} else {
    Write-Warn "ARTEX source tree not detected at $ProjectDir"
}
$configPath = Join-Path $ProjectDir 'config.json'
if (Test-Path $configPath) {
    Write-Ok "config.json exists: $configPath"
    try {
        $cfg = Get-Content $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
        $db = $cfg.database
        if ($null -ne $db -and (($db.dsn) -or ($db.host -and $db.user -and $db.dbname))) {
            Write-Ok "config.json contains database settings"
        } else {
            Write-Warn "config.json exists but database settings look incomplete"
        }
    } catch { Write-Warn "config.json could not be parsed: $($_.Exception.Message)" }
} elseif ($env:ARTEX_PG_DSN) {
    Write-Ok "ARTEX_PG_DSN environment variable is set"
} else {
    Write-Warn "No config.json and ARTEX_PG_DSN is empty; ARTEX needs database config to start"
}

$skills = Join-Path $ProjectDir 'skills'
if ((Test-Path (Join-Path $skills 'api-recon\SKILL.md')) -or (Test-Path (Join-Path $skills 'api-recon/SKILL.md'))) {
    Write-Ok "skills directory present: $skills"
} else {
    Write-Warn "skills directory not found or incomplete: $skills"
}

if ((Test-Path (Join-Path $ProjectDir 'artex.exe')) -or (Test-Path (Join-Path $ProjectDir 'artex'))) {
    Write-Ok "artex binary found in project dir"
} else {
    Write-Info "artex.exe not built yet (build with: `$env:CGO_ENABLED='0'; go build -tags embedui -o artex.exe ./cmd/artex)"
}

$dataDir = Join-Path $ProjectDir 'data'
if (Test-Path $dataDir) {
    try {
        $probe = Join-Path $dataDir ('.write-test-' + [guid]::NewGuid().ToString('N'))
        [IO.File]::WriteAllText($probe, 'ok')
        Remove-Item $probe -Force -ErrorAction SilentlyContinue
        Write-Ok "data/ exists and is writable"
    } catch { Write-Fail "data/ exists but is NOT writable: $($_.Exception.Message)" }
} else {
    Write-Ok "data/ will be created at runtime (project dir is writable)"
}

# ---------- ports ----------
Write-Info "---- Ports ----"
function Test-PortBusy {
    param([int]$Port)
    # netstat is much faster and more reliable than Get-NetTCPConnection on some hosts
    $lines = netstat -ano 2>$null | Select-String -Pattern (":" + $Port + "\s+.*LISTENING")
    return ($null -ne $lines)
}
foreach ($pair in @(@(8787,'ARTEX web/API'), @(8788,'traffic MITM proxy'))) {
    $port = [int]$pair[0]; $label = $pair[1]
    if (Test-PortBusy $port) { Write-Warn "port $port ($label) is already in use" }
    else { Write-Ok "port $port ($label) is free" }
}

# ---------- LLM env (existence only) ----------
Write-Info "---- LLM configuration ----"
$llmEnv = @()
foreach ($v in @('ANTHROPIC_API_KEY','OPENAI_API_KEY','ARTEX_LLM_PROVIDER','ARTEX_LLM_MODEL','ARTEX_LLM_BASE_URL')) {
    $val = [Environment]::GetEnvironmentVariable($v)
    if ($val -and $val.Trim().Length -gt 0) { $llmEnv += $v }
}
if ($llmEnv.Count -gt 0) { Write-Ok ("LLM env present: " + ($llmEnv -join ', ') + " (values not printed)") }
else { Write-Warn "No LLM env vars set; configure LLM later in UI: System -> LLM" }

Write-Host "============================================================"
Write-Host ("SUMMARY: PASS=" + $script:Pass + " WARN=" + $script:Warn + " FAIL=" + $script:Fail)
if ($script:Fail -gt 0) {
    Write-Host "Result: NOT READY - resolve FAIL items above before source-build deployment."
    Write-Host "Tips: use Docker Compose or a prebuilt Release binary if Go/Node are not installed."
    exit 1
}
Write-Host "Result: READY (review WARN items as needed)."
exit 0

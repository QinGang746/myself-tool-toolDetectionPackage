# EnvKit environment tool library (Windows / PowerShell 5.1+)
# Dot-sourced by envkit-tool.ps1 (GUI + CLI) and background jobs.

function Get-EnvKitToolDefs {
    return @(
        [pscustomobject]@{ Id='go';         Name='Go 语言 (>=1.26.3)';       Category='构建必需'; Required=$true;  Desc='编译 Go 服务端与单二进制程序' }
        [pscustomobject]@{ Id='node';       Name='Node.js (>=20) + npm';     Category='构建必需'; Required=$true;  Desc='构建内嵌前端静态资源' }
        [pscustomobject]@{ Id='postgres';   Name='PostgreSQL 16 (服务+psql)';Category='运行必需'; Required=$true;  Desc='本地关系型数据库服务（默认端口 5432）' }
        [pscustomobject]@{ Id='git';        Name='Git';                      Category='推荐工具'; Required=$false; Desc='版本管理 / 技能脚本' }
        [pscustomobject]@{ Id='python';     Name='Python 3';                 Category='推荐工具'; Required=$false; Desc='Agent / 技能脚本运行环境' }
        [pscustomobject]@{ Id='rg';         Name='ripgrep (rg)';             Category='推荐工具'; Required=$false; Desc='代码/响应检索工具' }
        [pscustomobject]@{ Id='jq';         Name='jq';                       Category='推荐工具'; Required=$false; Desc='JSON 处理工具' }
        [pscustomobject]@{ Id='curl';       Name='curl';                     Category='推荐工具'; Required=$false; Desc='HTTP 请求工具' }
        [pscustomobject]@{ Id='nmap';       Name='nmap';                     Category='可选工具'; Required=$false; Desc='端口/服务探测' }
        [pscustomobject]@{ Id='playwright'; Name='playwright-cli + Chromium';Category='可选工具'; Required=$false; Desc='浏览器自动化技能' }
        [pscustomobject]@{ Id='docker';     Name='Docker (Desktop/CLI)';     Category='可选工具'; Required=$false; Desc='容器部署 / Docker 数据库' }
    )
}

function Get-EnvKitToolDef {
    param([string]$Id)
    $defs = Get-EnvKitToolDefs
    foreach ($d in $defs) { if ($d.Id -eq $Id) { return $d } }
    return $null
}

function Get-EnvKitToolIds {
    $ids = @()
    foreach ($d in (Get-EnvKitToolDefs)) { $ids += $d.Id }
    return $ids
}

function Find-EnvKitCmd {
    param([string]$Name, [string[]]$ExtraPaths = @())
    $c = Get-Command $Name -ErrorAction SilentlyContinue
    if ($null -ne $c) { return $c.Source }
    foreach ($p in $ExtraPaths) {
        if ($p -and (Test-Path $p)) { return $p }
    }
    return $null
}

function Get-EnvKitKnownPaths {
    return @{
        go       = @('C:\Program Files\Go\bin\go.exe')
        node     = @('C:\Program Files\nodejs\node.exe')
        npm      = @('C:\Program Files\nodejs\npm.cmd')
        psql     = @('C:\Program Files\PostgreSQL\16\bin\psql.exe','C:\Program Files\PostgreSQL\17\bin\psql.exe','C:\Program Files\PostgreSQL\15\bin\psql.exe')
        git      = @('C:\Program Files\Git\cmd\git.exe')
        python   = @('C:\Users\*\AppData\Local\Programs\Python\Python3*\python.exe','C:\Program Files\Python3*\python.exe')
    }
}

function Test-EnvKitVersionGE {
    param([string]$Actual, [string]$Required)
    $a = $Actual.TrimStart('v','V')
    $r = $Required.TrimStart('v','V')
    try { return ([version]$a -ge [version]$r) } catch { return $false }
}

function Test-EnvKitTool {
    param([string]$Id)
    $def = Get-EnvKitToolDef -Id $Id
    if ($null -eq $def) {
        return [pscustomobject]@{ Id=$Id; Name=$Id; Ok=$false; Level='FAIL'; Detail='未知工具 id' }
    }
    $level = 'FAIL'
    $ok = $false
    $detail = ''
    try {
        switch ($Id) {
            'go' {
                $p = Find-EnvKitCmd 'go' @('C:\Program Files\Go\bin\go.exe')
                if ($null -ne $p) {
                    $out = & $p version 2>$null
                    if ($out -match 'go([0-9]+\.[0-9]+(\.[0-9]+)?)') {
                        $v = $Matches[1]
                        if (Test-EnvKitVersionGE $v '1.26.3') { $ok=$true; $level='OK'; $detail="Go $v ($p)" }
                        else { $ok=$false; $level='FAIL'; $detail="Go $v 版本过低，需 >= 1.26.3 ($p)" }
                    } else { $detail="无法解析版本: $out" }
                } else { $detail='未安装（需要 Go >= 1.26.3）' }
            }
            'node' {
                $p = Find-EnvKitCmd 'node' @('C:\Program Files\nodejs\node.exe')
                $npm = Find-EnvKitCmd 'npm' @('C:\Program Files\nodejs\npm.cmd')
                if ($null -ne $p) {
                    $v = (& $p -v 2>$null).TrimStart('v')
                    $major = 0
                    if ($v -match '^([0-9]+)') { $major = [int]$Matches[1] }
                    if ($major -ge 20) {
                        if ($null -ne $npm) { $ok=$true; $level='OK'; $detail="Node.js v$v, npm $(& $npm -v 2>$null) ($p)" }
                        else { $ok=$false; $level='FAIL'; $detail="Node.js v$v 已有，但未找到 npm ($p)" }
                    } else { $ok=$false; $level='FAIL'; $detail="Node.js v$v 版本过低，需 >= 20 ($p)" }
                } else { $detail='未安装（需要 Node.js >= 20 与 npm）' }
            }
            'postgres' {
                $p = Find-EnvKitCmd 'psql' @('C:\Program Files\PostgreSQL\16\bin\psql.exe','C:\Program Files\PostgreSQL\17\bin\psql.exe','C:\Program Files\PostgreSQL\15\bin\psql.exe')
                $svc = Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'postgres' -or $_.DisplayName -match 'postgres' } | Select-Object -First 1
                $port = $false
                $ns = netstat -ano 2>$null | Select-String -Pattern ':5432\s'
                if ($null -ne $ns) { foreach ($l in $ns) { if ($l -match 'LISTENING') { $port = $true } } }
                if ($null -ne $p) {
                    $pv = (& $p --version 2>$null)
                    if ($null -ne $svc -and $svc.Status -eq 'Running' -and $port) { $ok=$true; $level='OK'; $detail="$pv；服务 $($svc.Name) Running；5432 监听中 ($p)" }
                    elseif ($null -ne $svc) { $ok=$false; $level='FAIL'; $detail="$pv；服务 $($svc.Name) 状态 $($svc.Status)，端口5432监听=$port" }
                    elseif ($port) { $ok=$true; $level='OK'; $detail="$pv；5432 监听中（无 Windows 服务检测到，可能远程/Docker） ($p)" }
                    else { $ok=$false; $level='FAIL'; $detail="$pv 已有，但未检测到 PostgreSQL 服务/5432 监听" }
                } else { $detail='未安装（需要 PostgreSQL 16 服务与 psql）' }
            }
            'git' {
                $p = Find-EnvKitCmd 'git' @('C:\Program Files\Git\cmd\git.exe')
                if ($null -ne $p) { $v = (& $p --version 2>$null); $ok=$true; $level='OK'; $detail="$v ($p)" }
                else { $detail='未安装' }
            }
            'python' {
                $p = Find-EnvKitCmd 'python' @()
                if ($null -eq $p) {
                    $py = Find-EnvKitCmd 'py' @()
                    if ($null -ne $py) { $p = $py }
                }
                if ($null -ne $p) {
                    $v = (& $p --version 2>&1 | Out-String).Trim()
                    if ($LASTEXITCODE -eq 0 -and $v -match 'Python') { $ok=$true; $level='OK'; $detail="$v ($p)" }
                    else { $detail="python 命令异常: $v" }
                } else { $detail='未安装 Python 3' }
            }
            'rg' {
                $p = Find-EnvKitCmd 'rg' @()
                if ($null -ne $p) { $v = ((& $p --version 2>$null) | Select-Object -First 1); $ok=$true; $level='OK'; $detail="$v ($p)" }
                else { $detail='未安装 ripgrep' }
            }
            'jq' {
                $p = Find-EnvKitCmd 'jq' @()
                if ($null -ne $p) { $v = (& $p --version 2>$null); $ok=$true; $level='OK'; $detail="$v ($p)" }
                else { $detail='未安装 jq' }
            }
            'curl' {
                $p = Find-EnvKitCmd 'curl.exe' @(); if ($null -eq $p) { $p = Find-EnvKitCmd 'curl' @() }
                if ($null -ne $p) { $v = ((& $p --version 2>$null) | Select-Object -First 1); $ok=$true; $level='OK'; $detail="$v ($p)" }
                else { $detail='未找到 curl' }
            }
            'nmap' {
                $p = Find-EnvKitCmd 'nmap' @('C:\Program Files (x86)\Nmap\nmap.exe','C:\Program Files\Nmap\nmap.exe')
                if ($null -ne $p) { $v = ((& $p --version 2>$null) | Select-Object -First 1); $ok=$true; $level='OK'; $detail="$v ($p)" }
                else { $detail='未安装 nmap' }
            }
            'playwright' {
                $p = Find-EnvKitCmd 'playwright-cli' @()
                if ($null -ne $p) { $ok=$true; $level='OK'; $detail="playwright-cli 可用 ($p)" }
                else { $detail='未安装 playwright-cli（需先安装 Node.js，再全局安装 @playwright/cli 等）' }
            }
            'docker' {
                $p = Find-EnvKitCmd 'docker' @('C:\Program Files\Docker\Docker\resources\bin\docker.exe')
                if ($null -ne $p) { $v = (& $p --version 2>$null); $ok=$true; $level='OK'; $detail="$v ($p)" }
                else { $detail='未安装 Docker（可选，Docker Desktop 需要 WSL2）' }
            }
            default { $detail='未实现检查' }
        }
    } catch {
        $detail = "检查异常: $($_.Exception.Message)"
    }
    if (-not $ok) {
        if ($def.Required) { $level = 'FAIL' } else { $level = 'WARN' }
    }
    return [pscustomobject]@{ Id=$Id; Name=$def.Name; Ok=$ok; Level=$level; Detail=$detail }
}

function Invoke-EnvKitWinget {
    param([string]$PackageId, [string[]]$ExtraArgs = @(), [scriptblock]$Log)
    $wg = Find-EnvKitCmd 'winget' @()
    if ($null -eq $wg) {
        & $Log "未找到 winget，无法自动安装 $PackageId（请从 Microsoft Store 安装 App Installer）"
        return $false
    }
    $args = @('install','--id',$PackageId,'--exact','--source','winget','--silent','--accept-package-agreements','--accept-source-agreements','--disable-interactivity') + $ExtraArgs
    & $Log ("执行: winget " + ($args -join ' '))
    try {
        & $wg @args 2>&1 | ForEach-Object { & $Log $_.ToString() }
        $code = $LASTEXITCODE
        & $Log "winget 退出码: $code"
        return ($code -eq 0)
    } catch {
        & $Log ("winget 执行异常: " + $_.Exception.Message)
        return $false
    }
}

function Install-EnvKitTool {
    param([string]$Id, [scriptblock]$Log)
    if ($null -eq $Log) { $Log = { param($s) Write-Output $s } }
    $def = Get-EnvKitToolDef -Id $Id
    if ($null -eq $def) { & $Log "未知工具 id: $Id"; return $false }
    & $Log ("---- 安装: " + $def.Name + " ----")
    $ok = $false
    switch ($Id) {
        'go'         { $ok = Invoke-EnvKitWinget -PackageId 'GoLang.Go' -Log $Log }
        'node'       { $ok = Invoke-EnvKitWinget -PackageId 'OpenJS.NodeJS.LTS' -Log $Log }
        'postgres'   {
            & $Log '提示: 无人值守安装将把 postgres 超级用户密码设为 EnvKitPg_2026、端口 5432；安装耗时可能数分钟，请耐心等待。'
            $ok = Invoke-EnvKitWinget -PackageId 'PostgreSQL.PostgreSQL.16' -ExtraArgs @('--override','--mode unattended --unattendedmodeui none --superpassword EnvKitPg_2026 --serverport 5432') -Log $Log
        }
        'git'        { $ok = Invoke-EnvKitWinget -PackageId 'Git.Git' -Log $Log }
        'python'     { $ok = Invoke-EnvKitWinget -PackageId 'Python.Python.3.12' -Log $Log }
        'rg'         { $ok = Invoke-EnvKitWinget -PackageId 'BurntSushi.ripgrep.MSVC' -Log $Log }
        'jq'         { $ok = Invoke-EnvKitWinget -PackageId 'jqlang.jq' -Log $Log }
        'nmap'       { $ok = Invoke-EnvKitWinget -PackageId 'Insecure.Nmap' -Log $Log }
        'curl'       {
            $p = Find-EnvKitCmd 'curl.exe' @()
            if ($null -ne $p) { & $Log "curl 已存在，无需安装: $p"; $ok = $true }
            else { & $Log 'Windows 内置 curl 缺失，请通过 Windows Update 或安装 curl for Windows'; $ok = $false }
        }
        'docker'     {
            & $Log '警告: Docker Desktop 体积较大且需要 WSL2，安装后可能要求重启系统。'
            $ok = Invoke-EnvKitWinget -PackageId 'Docker.DockerDesktop' -Log $Log
        }
        'playwright' {
            $npm = Find-EnvKitCmd 'npm' @('C:\Program Files\nodejs\npm.cmd')
            $npx = Find-EnvKitCmd 'npx' @('C:\Program Files\nodejs\npx.cmd')
            if ($null -eq $npm -or $null -eq $npx) { & $Log '未找到 npm/npx，请先安装 Node.js >= 20'; $ok = $false; break }
            & $Log '执行: npm install -g @playwright/mcp@latest @playwright/cli@latest playwright@latest'
            & $npm install -g '@playwright/mcp@latest' '@playwright/cli@latest' 'playwright@latest' 2>&1 | ForEach-Object { & $Log $_.ToString() }
            if ($LASTEXITCODE -ne 0) { & $Log "npm 安装失败，退出码 $LASTEXITCODE"; $ok = $false; break }
            # playwright 命令可能由 npm global 安装；尝试 npx playwright / 直接定位
            $pw = Find-EnvKitCmd 'playwright' @()
            & $Log '安装 Chromium 浏览器（playwright install chromium）...'
            if ($null -ne $pw) { & $pw install chromium 2>&1 | ForEach-Object { & $Log $_.ToString() }; $ok = ($LASTEXITCODE -eq 0) }
            else { & $npx playwright install chromium 2>&1 | ForEach-Object { & $Log $_.ToString() }; $ok = ($LASTEXITCODE -eq 0) }
        }
        default { & $Log "不支持的安装 id: $Id"; $ok = $false }
    }
    & $Log ("---- 安装结束: " + $def.Name + " => " + $(if ($ok) { '成功' } else { '失败/需手动处理' }) + " ----")
    return $ok
}

$ErrorActionPreference = 'Stop'
$packageDir = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$entry = (Resolve-Path -LiteralPath (Join-Path $packageDir 'mcp/index.js')).Path.Replace('\', '/')
$node = (Get-Command node -ErrorAction Stop).Source
$codex = (Get-Command codex -ErrorAction Stop).Source
$nodeVersion = [version]((& $node --version).TrimStart('v'))
if ($nodeVersion.Major -lt 22) { throw 'WSAI Desktop requires Node.js 22 or newer.' }

if (-not (Get-Command winapp -ErrorAction SilentlyContinue)) {
  $winget = (Get-Command winget -ErrorAction Stop).Source
  & $winget install --id Microsoft.WinAppCli --exact --source winget --accept-package-agreements --accept-source-agreements --disable-interactivity
  if ($LASTEXITCODE -ne 0) { throw 'Could not install Microsoft WinApp CLI.' }
}
$winapp = Get-Command winapp -ErrorAction SilentlyContinue
if (-not $winapp) { throw 'WinApp CLI was installed but is not on PATH. Open a new PowerShell session and rerun setup.' }
Write-Host "Using $((& $winapp.Source --version | Select-Object -Last 1).Trim())"

Push-Location $packageDir
try {
  & npm.cmd ci --ignore-scripts
  if ($LASTEXITCODE -ne 0) { throw 'npm ci failed.' }
  & npm.cmd run check
  if ($LASTEXITCODE -ne 0) { throw 'Package checks failed.' }
  & npm.cmd test
  if ($LASTEXITCODE -ne 0) { throw 'Package tests failed.' }

  $serversJson = & $codex mcp list --json
  if ($LASTEXITCODE -ne 0) { throw 'Could not list Codex MCP servers.' }
  $servers = ConvertFrom-Json -InputObject ($serversJson -join "`n")
  $existing = @($servers | Where-Object { $_.name -eq 'wsai-desktop' })
  if ($existing.Count -gt 0) {
    $existing = $existing[0]
    $configuredEntry = [string]$existing.transport.args[0]
    if ($existing.transport.type -ne 'stdio' -or
        -not [string]::Equals($configuredEntry.Replace('\', '/'), $entry, [StringComparison]::OrdinalIgnoreCase)) {
      throw "Codex already has a different wsai-desktop entry ($configuredEntry). Expected $entry."
    }
    if ($existing.enabled -eq $false) { throw 'The matching MCP entry is disabled. Enable it in Codex settings.' }
    Write-Host 'Codex MCP wsai-desktop is already configured.'
  } else {
    & $codex mcp add wsai-desktop -- $node $entry
    if ($LASTEXITCODE -ne 0) { throw 'Could not register wsai-desktop in Codex.' }
  }
  Write-Host 'WSAI Desktop is ready. Open a fresh Codex session to load the new MCP tools.'
} finally {
  Pop-Location
}

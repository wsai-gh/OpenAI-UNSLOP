$ErrorActionPreference = 'Stop'
$packageDir = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$entry = (Resolve-Path -LiteralPath (Join-Path $packageDir 'mcp/index.js')).Path.Replace('\', '/')
$node = (Get-Command node -ErrorAction Stop).Source
$codex = (Get-Command codex -ErrorAction Stop).Source
$nodeVersion = [version]((& $node --version).TrimStart('v'))
if ($nodeVersion.Major -lt 22) { throw 'WSAI Chrome requires Node.js 22 or newer.' }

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
  $existing = @($servers | Where-Object { $_.name -eq 'wsai-chrome' })
  if ($existing.Count -gt 0) {
    $existing = $existing[0]
    $configuredEntry = [string]$existing.transport.args[0]
    if ($existing.transport.type -ne 'stdio' -or
        -not [string]::Equals($configuredEntry.Replace('\', '/'), $entry, [StringComparison]::OrdinalIgnoreCase)) {
      throw 'Codex already has a different wsai-chrome entry. Review it before replacing it.'
    }
    if ($existing.enabled -eq $false) { throw 'The matching MCP entry is disabled. Enable it in Codex settings.' }
    Write-Host 'Codex MCP wsai-chrome is already configured.'
  } else {
    & $codex mcp add wsai-chrome -- $node $entry
    if ($LASTEXITCODE -ne 0) { throw 'Could not register wsai-chrome in Codex.' }
  }

  Write-Host ''
  Write-Host 'Next: open chrome://extensions, enable Developer mode and load this folder:'
  Write-Host (Join-Path $packageDir 'extension')
  Write-Host 'Open WSAI Chrome Options, then run npm run token here and paste the token into Pairing and port.'
  Write-Host 'Open a fresh Codex session to start the local bridge automatically.'
  Write-Host 'Check http://127.0.0.1:17373/health for extensionConnected: true.'
} finally {
  Pop-Location
}

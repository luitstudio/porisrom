$ErrorActionPreference = 'Stop'

$checks = @(
  @{ Name = 'Main backend'; Url = 'http://127.0.0.1:4000/health/ready' },
  @{ Name = 'V4 backend'; Url = 'http://127.0.0.1:4001/health/ready' },
  @{ Name = 'Frontend'; Url = 'http://127.0.0.1:3000/auth/login' },
  @{ Name = 'Admin'; Url = 'http://127.0.0.1:3001/login' },
  @{ Name = 'V4 frontend'; Url = 'http://127.0.0.1:3002/auth/login' }
)
$failed = $false
foreach ($check in $checks) {
  try {
    $response = Invoke-WebRequest -UseBasicParsing -Uri $check.Url -TimeoutSec 5
    Write-Host ("{0}: HTTP {1}" -f $check.Name, $response.StatusCode)
  } catch {
    $failed = $true
    Write-Warning ("{0}: unavailable ({1})" -f $check.Name, $_.Exception.Message)
  }
}
if ($failed) { exit 1 }

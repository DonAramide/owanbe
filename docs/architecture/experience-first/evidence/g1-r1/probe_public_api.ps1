# OEFA G1-R1 — local anonymous public/finance HTTP probes (no live money).
# Compatible with Windows PowerShell 5.1
$ErrorActionPreference = 'Continue'
$base = 'http://127.0.0.1:8080/v1'
$tenant = '11111111-1111-4111-8111-111111111111'
$eventId = '33333333-3333-4333-8333-333333333333'
$vendorId = '44444444-4444-4444-8444-444444444444'
$script:out = @()

function Probe($name, $method, $path, $headers, $body) {
  if ($headers -eq $null) { $headers = @{} }
  $uri = "$base$path"
  $code = -1
  $snippet = ''
  try {
    $h = @{ 'Accept' = 'application/json' }
    foreach ($k in $headers.Keys) { $h[$k] = $headers[$k] }
    $params = @{ Uri = $uri; Method = $method; Headers = $h; TimeoutSec = 15 }
    if ($null -ne $body) {
      $params.ContentType = 'application/json'
      $params.Body = ($body | ConvertTo-Json -Compress)
    }
    $resp = Invoke-WebRequest @params
    $code = [int]$resp.StatusCode
    $content = [string]$resp.Content
    if ($content.Length -gt 180) { $snippet = $content.Substring(0, 180) } else { $snippet = $content }
  } catch {
    $ex = $_.Exception
    $respObj = $ex.Response
    if ($null -ne $respObj) {
      $code = [int]$respObj.StatusCode
      try {
        $reader = New-Object System.IO.StreamReader($respObj.GetResponseStream())
        $content = $reader.ReadToEnd()
        if ($content.Length -gt 180) { $snippet = $content.Substring(0, 180) } else { $snippet = $content }
      } catch { $snippet = $ex.Message }
    } else {
      $snippet = $ex.Message
    }
  }
  $row = [pscustomobject]@{ name = $name; method = $method; path = $path; status = $code; body = $snippet }
  $script:out += $row
  Write-Host ("{0,-42} {1} {2}" -f $name, $code, $snippet)
}

try {
  $h = Invoke-WebRequest -Uri 'http://127.0.0.1:8080/health' -TimeoutSec 10
  Write-Host "health $($h.StatusCode)"
} catch {
  try {
    $h = Invoke-WebRequest -Uri 'http://127.0.0.1:8080/v1/health' -TimeoutSec 10
    Write-Host "v1/health $($h.StatusCode)"
  } catch { Write-Host "health FAIL $($_.Exception.Message)" }
}

$th = @{ 'X-Tenant-Id' = $tenant }

Probe 'finance.summary.anon' 'GET' "/events/$eventId/finance/summary" $th $null
Probe 'finance.hub.anon' 'GET' '/organizers/me/finance/hub' $th $null
Probe 'finance.payout.anon' 'POST' "/organizers/$vendorId/payouts?amountMinor=100" $th @{ accountNumber='1'; bankCode='1'; accountName='x' }
Probe 'finance.summary.noTenant' 'GET' "/events/$eventId/finance/summary" @{} $null
Probe 'finance.summary.badJwt' 'GET' "/events/$eventId/finance/summary" (@{ 'X-Tenant-Id' = $tenant; Authorization = 'Bearer not.a.jwt' }) $null

Probe 'events.list.public' 'GET' '/events' $th $null
Probe 'events.get.unknown' 'GET' "/events/$eventId" $th $null
Probe 'vendors.list.public' 'GET' '/vendors' $th $null
Probe 'vendors.services.unknown' 'GET' "/vendors/$vendorId/services" $th $null
Probe 'rentals.catalog' 'GET' '/rentals/catalog' $th $null

Probe 'rentals.inventory.anon' 'GET' "/vendors/$vendorId/rentals/inventory" $th $null
Probe 'rentals.booking.approve.anon' 'POST' "/vendors/$vendorId/rentals/bookings/$eventId/approve" $th @{ quantity = 1 }

$jsonPath = Join-Path $PSScriptRoot 'public_api_probe_results.json'
$script:out | ConvertTo-Json -Depth 4 | Set-Content $jsonPath -Encoding UTF8
Write-Host "WROTE $jsonPath"

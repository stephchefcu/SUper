# Grants "allUsers" the Cloud Functions Invoker role on every callable (1st gen) function.
#
# Why: callables must be reachable from the web app; each one enforces App Check, auth,
# suspension and its own permissions itself. The Firebase CLI only adds this binding when it
# CREATES a callable, so a failed first deploy can leave callables answering 403 Forbidden,
# which the web client reports as "FirebaseError: internal".
#
# Usage (needs the gcloud CLI, signed in with `gcloud auth login`):
#   powershell -ExecutionPolicy Bypass -File scripts\grant-callable-invoker.ps1 -Project super-satashkent
param(
  [Parameter(Mandatory = $true)][string]$Project,
  [string]$Region = "us-central1"
)

$gcloud = (Get-Command gcloud.cmd -ErrorAction SilentlyContinue).Source
if (-not $gcloud) { $gcloud = "$env:LOCALAPPDATA\Google\Cloud SDK\google-cloud-sdk\bin\gcloud.cmd" }
if (-not (Test-Path $gcloud)) { throw "gcloud not found. Install it with: winget install Google.CloudSDK" }

# Firebase labels every callable with deployment-callable=true
$names = @(& $gcloud functions list --project=$Project --regions=$Region `
  --filter="labels.deployment-callable=true" --format="value(name.basename())" | Where-Object { $_ })
if ($names.Count -eq 0) { throw "No callable functions found in $Project ($Region)." }

"Granting public invoke on $($names.Count) callables in $Project ($Region)..."
$failed = 0
foreach ($fn in $names) {
  & $gcloud functions add-iam-policy-binding $fn --project=$Project --region=$Region `
    --member=allUsers --role=roles/cloudfunctions.invoker --quiet 2>$null | Out-Null
  if ($LASTEXITCODE -eq 0) { "  ok    $fn" } else { "  FAIL  $fn"; $failed++ }
}
if ($failed -gt 0) { throw "$failed function(s) failed." }
"Done."

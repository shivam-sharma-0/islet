$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$framework = Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319"
$compiler = Join-Path $framework "csc.exe"
$bin = Join-Path $root "bin"

New-Item -ItemType Directory -Force $bin | Out-Null

function Build([string]$name, [string]$folder, [string[]]$assemblies) {
    $references = $assemblies | ForEach-Object { "/reference:$_" }
    $sources = Get-ChildItem (Join-Path $root $folder) -Filter *.cs | ForEach-Object { $_.FullName }
    $output = Join-Path $bin "$name.exe"
    & $compiler /nologo /codepage:65001 /target:exe /optimize+ "/out:$output" $references $sources
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    Write-Output "Built $output"
}

$web = Join-Path $framework "System.Web.Extensions.dll"

Build "IsletHelper" "src" @(
    "System.dll",
    "System.Core.dll",
    "System.Windows.Forms.dll",
    $web,
    (Join-Path $framework "WPF\UIAutomationClient.dll"),
    (Join-Path $framework "WPF\UIAutomationTypes.dll"),
    (Join-Path $framework "WPF\WindowsBase.dll")
)

Build "IsletHook" "hook" @("System.dll", "System.Core.dll", $web)

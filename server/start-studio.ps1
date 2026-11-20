param([string]$MongoExe = '')

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$python = Join-Path $PSScriptRoot 'venv/Scripts/python.exe'
$processes = @()
try {
    if ($MongoExe) {
        $dbPath = Join-Path $PSScriptRoot '.local/db'
        New-Item -ItemType Directory -Force -Path $dbPath | Out-Null
        $processes += Start-Process -FilePath (Resolve-Path -LiteralPath $MongoExe).Path -ArgumentList '--bind_ip','127.0.0.1','--dbpath',('"' + $dbPath + '"') -WindowStyle Hidden -PassThru
    }
    $processes += Start-Process -FilePath $python -ArgumentList '-m','app.worker' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru
    & $python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
} finally {
    $processes | ForEach-Object { Stop-Process -Id $_.Id -ErrorAction SilentlyContinue }
}

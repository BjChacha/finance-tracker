# Builds the persistent QA UI dump helper used by scripts/qa/run.mjs.
# Usage: powershell -File scripts/qa/uidump/build.ps1
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } elseif ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
$bt = Get-ChildItem (Join-Path $sdk 'build-tools') -Directory | Sort-Object Name | Select-Object -Last 1
$androidJar = Join-Path $sdk 'platforms\android-36\android.jar'
$build = Join-Path $here 'build'
$classes = Join-Path $build 'classes'
$dex = Join-Path $build 'dex'
Remove-Item $build -Recurse -Force -ErrorAction SilentlyContinue
New-Item $classes, $dex -ItemType Directory -Force | Out-Null

$src = Join-Path $here 'src\com\qa\uidump\UiDaemon.java'
javac -source 8 -target 8 -encoding UTF-8 -cp $androidJar -d $classes $src
if ($LASTEXITCODE -ne 0) { throw 'javac failed' }

& (Join-Path $bt.FullName 'd8.bat') --lib $androidJar --output $dex (Join-Path $classes 'com\qa\uidump\UiDaemon.class')
if ($LASTEXITCODE -ne 0) { throw 'd8 failed' }

$jar = Join-Path $build 'ui-daemon.jar'
python -c "import zipfile,sys; z=zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED); z.write(sys.argv[2],'classes.dex'); z.close()" $jar (Join-Path $dex 'classes.dex')
if ($LASTEXITCODE -ne 0) { throw 'jar packaging failed' }

Copy-Item $jar (Join-Path $here 'qa-ui-daemon.jar') -Force
Write-Host "built $(Join-Path $here 'qa-ui-daemon.jar')"

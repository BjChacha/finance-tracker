# Builds the deterministic QA helper IME (Unicode text injection for the UI runner).
# Usage: powershell -File scripts/qa/ime/build.ps1
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } elseif ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
$bt = Get-ChildItem (Join-Path $sdk 'build-tools') -Directory | Sort-Object Name | Select-Object -Last 1
$androidJar = Join-Path $sdk 'platforms\android-36\android.jar'
$build = Join-Path $here 'build'
$classes = Join-Path $build 'classes'
$dex = Join-Path $build 'dex'
$res = Join-Path $build 'res'
Remove-Item $build -Recurse -Force -ErrorAction SilentlyContinue
New-Item $classes, $dex -ItemType Directory -Force | Out-Null
New-Item $res -ItemType Directory -Force | Out-Null

$srcdir = Join-Path $here 'src\com\qa\adbime'
javac -source 8 -target 8 -cp $androidJar -d $classes (Get-ChildItem $srcdir -Filter *.java | ForEach-Object FullName)
if ($LASTEXITCODE -ne 0) { throw 'javac failed' }

& (Join-Path $bt.FullName 'd8.bat') --lib $androidJar --output $dex (Get-ChildItem $classes -Recurse -Filter *.class | ForEach-Object FullName)
if ($LASTEXITCODE -ne 0) { throw 'd8 failed' }

$aapt2 = Join-Path $bt.FullName 'aapt2.exe'
& $aapt2 compile --dir (Join-Path $here 'res') -o (Join-Path $build 'res.zip')
if ($LASTEXITCODE -ne 0) { throw 'aapt2 compile failed' }
& $aapt2 link -o (Join-Path $build 'base.apk') -I $androidJar --manifest (Join-Path $here 'AndroidManifest.xml') (Join-Path $build 'res.zip') --java $build
if ($LASTEXITCODE -ne 0) { throw 'aapt2 link failed' }

Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::Open((Join-Path $build 'base.apk'), 'Update')
$dexEntry = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, (Join-Path $dex 'classes.dex'), 'classes.dex')
$zip.Dispose()

$unaligned = Join-Path $build 'unaligned.apk'
Copy-Item (Join-Path $build 'base.apk') $unaligned
& (Join-Path $bt.FullName 'zipalign.exe') -f 4 $unaligned (Join-Path $build 'aligned.apk')
if ($LASTEXITCODE -ne 0) { throw 'zipalign failed' }
$keystore = Join-Path $env:USERPROFILE '.android\debug.keystore'
& (Join-Path $bt.FullName 'apksigner.bat') sign --ks $keystore --ks-pass pass:android --key-pass pass:android --ks-key-alias androiddebugkey --out (Join-Path $here 'adb-ime.apk') (Join-Path $build 'aligned.apk')
if ($LASTEXITCODE -ne 0) { throw 'apksigner failed' }
Write-Host "built $(Join-Path $here 'adb-ime.apk')"

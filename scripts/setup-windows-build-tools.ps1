#requires -Version 5.1
<#
Installs the Visual C++ toolchain and Windows SDK required to rebuild
native Node.js dependencies (notably better-sqlite3) for Electron.
Run from an elevated PowerShell terminal.
#>
$ErrorActionPreference = 'Stop'

$programFilesX86 = [Environment]::GetFolderPath('ProgramFilesX86')
$vswhere = Join-Path $programFilesX86 'Microsoft Visual Studio\Installer\vswhere.exe'
$setup = Join-Path $programFilesX86 'Microsoft Visual Studio\Installer\setup.exe'
$workload = 'Microsoft.VisualStudio.Workload.VCTools'

if (-not (Test-Path $setup)) { throw 'Visual Studio Installer was not found. Install Visual Studio 2022 or Build Tools first.' }
$installationPath = $null
if (Test-Path $vswhere) { $installationPath = (& $vswhere -latest -products '*' -property installationPath | Select-Object -First 1) }
if (-not $installationPath) { throw 'No Visual Studio installation was found. Install Visual Studio 2022 Build Tools from https://visualstudio.microsoft.com/visual-cpp-build-tools/ and rerun this script.' }

Write-Host "Adding the C++ build tools to: $installationPath"
$arguments = @('modify', '--installPath', $installationPath, '--add', $workload, '--includeRecommended', '--passive', '--norestart', '--wait')
$process = Start-Process -FilePath $setup -ArgumentList $arguments -Wait -PassThru -Verb RunAs
if ($process.ExitCode -notin @(0, 3010)) { throw "Visual Studio Installer failed with exit code $($process.ExitCode)." }
if ($process.ExitCode -eq 3010) { Write-Warning 'A Windows restart is required to finish setup.' }

Write-Host 'Verifying the MSVC x64 toolchain...'
$component = 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64'
$verified = (& $vswhere -latest -products '*' -requires $component -property installationPath | Select-Object -First 1)
if (-not $verified) { throw 'The MSVC x64 component is not detected yet. Check the Visual Studio Installer and rerun.' }
Write-Host "C++ build tools are ready in: $verified" -ForegroundColor Green
Write-Host 'You can now run: npm run electron:build'

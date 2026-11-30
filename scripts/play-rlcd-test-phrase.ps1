# SPDX-License-Identifier: Apache-2.0
param([Parameter(Mandatory)][string]$AudioFile, [Parameter(Mandatory)][string]$OutputName)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Devices.Enumeration.DeviceInformation,Windows.Devices.Enumeration,ContentType=WindowsRuntime]
$null = [Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$null = [Windows.Media.Playback.MediaPlayer,Windows.Media.Playback,ContentType=WindowsRuntime]
$null = [Windows.Media.Core.MediaSource,Windows.Media.Core,ContentType=WindowsRuntime]
function Receive-WinRT($operation, $resultType) {
    $method = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq "AsTask" -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
            $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1'
    } | Select-Object -First 1
    $task = $method.MakeGenericMethod($resultType).Invoke($null, @($operation))
    if (-not $task.Wait(5000)) { throw "Windows audio setup timed out." }
    return $task.Result
}
$devices = Receive-WinRT ([Windows.Devices.Enumeration.DeviceInformation]::FindAllAsync([Windows.Devices.Enumeration.DeviceClass]::AudioRender)) ([Windows.Devices.Enumeration.DeviceInformationCollection])
$device = @($devices | Where-Object { $_.Name.StartsWith($OutputName, [StringComparison]::OrdinalIgnoreCase) })
if ($device.Count -ne 1) { throw "Choose one available audio output." }
$file = Receive-WinRT ([Windows.Storage.StorageFile]::GetFileFromPathAsync($AudioFile)) ([Windows.Storage.StorageFile])
$player = [Windows.Media.Playback.MediaPlayer]::new()
try {
    $player.AudioDevice = $device[0]
    $player.Source = [Windows.Media.Core.MediaSource]::CreateFromStorageFile($file)
    $player.Play()
    Start-Sleep -Milliseconds 3200
} finally { $player.Pause(); $player.Dispose() }

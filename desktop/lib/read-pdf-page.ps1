# SPDX-License-Identifier: Apache-2.0
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Data.Pdf.PdfDocument,Windows.Data.Pdf,ContentType=WindowsRuntime]
$null = [Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
$methods = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 }
function Await-Result($op, $type) {
    $method = $methods | Where-Object { $_.IsGenericMethod -and $_.GetParameters()[0].ParameterType.Name -eq ('IAsyncOperation' + [char]96 + '1') } | Select-Object -First 1
    $task = $method.MakeGenericMethod($type).Invoke($null, @($op))
    $task.GetAwaiter().GetResult()
}
$file = Await-Result ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:CHARADOCK_PDF_FILE)) ([Windows.Storage.StorageFile])
$pdf = Await-Result ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
$page = $pdf.GetPage([uint32]([int]$env:CHARADOCK_PDF_PAGE - 1))
$buffer = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
try {
    $options = [Windows.Data.Pdf.PdfPageRenderOptions]::new()
    $scale = [Math]::Min(2, 1600 / [Math]::Max(1,[Math]::Max($page.Size.Width,$page.Size.Height)))
    $options.DestinationWidth = [uint32][Math]::Max(1,[Math]::Round($page.Size.Width * $scale))
    $options.DestinationHeight = [uint32][Math]::Max(1,[Math]::Round($page.Size.Height * $scale))
    $null = [Windows.Graphics.Imaging.BitmapEncoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
    $options.BitmapEncoderId = [Windows.Graphics.Imaging.BitmapEncoder]::PngEncoderId
    $operation = $page.RenderToStreamAsync($buffer,$options)
    $action = $methods | Where-Object { !$_.IsGenericMethod -and $_.GetParameters()[0].ParameterType.Name -eq "IAsyncAction" } | Select-Object -First 1
    $action.Invoke($null,@($operation)).Wait()
    $reader = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($buffer.GetInputStreamAt(0))
    $memory = [IO.MemoryStream]::new()
    try { $reader.CopyTo($memory); [Console]::WriteLine((@{pages=$pdf.PageCount;png=[Convert]::ToBase64String($memory.ToArray())} | ConvertTo-Json -Compress)) }
    finally { $reader.Dispose(); $memory.Dispose() }
} finally { $page.Dispose(); $buffer.Dispose() }

param([Parameter(Mandatory=$true)][string]$OutputDirectory)

$ErrorActionPreference = 'Stop'
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) {
    throw 'The Windows .NET Framework C# compiler is required.'
}
$png = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\icon.png')).Path
$source = Join-Path $PSScriptRoot 'Launcher.cs'
$destination = [IO.Directory]::CreateDirectory($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory))
$exe = Join-Path $destination.FullName 'RAVEN OS Home.exe'
if (Test-Path -LiteralPath $exe) { throw 'Choose a fresh output directory to avoid overwriting an existing launcher.' }

# Package the supplied PNG as a multi-resolution Windows icon with built-in .NET APIs.
Add-Type -AssemblyName System.Drawing
$ico = Join-Path ([IO.Path]::GetTempPath()) ('raven-' + [Guid]::NewGuid().ToString('N') + '.ico')
$image = [Drawing.Image]::FromFile($png)
try {
    $sizes = @(16, 24, 32, 48, 64, 128, 256)
    $writer = [IO.BinaryWriter]::new([IO.File]::Open($ico, [IO.FileMode]::CreateNew))
    try {
        $writer.Write([uint16]0)
        $writer.Write([uint16]1)
        $writer.Write([uint16]$sizes.Count)
        $offset = 6 + 16 * $sizes.Count
        foreach ($size in $sizes) {
            $bitmap = [Drawing.Bitmap]::new($size,$size)
            $graphics = [Drawing.Graphics]::FromImage($bitmap)
            $stream = [IO.MemoryStream]::new()
            try {
                $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                $graphics.DrawImage($image,0,0,$size,$size)
                $bitmap.Save($stream,[Drawing.Imaging.ImageFormat]::Png)
                $writer.Write([byte]($size % 256))
                $writer.Write([byte]($size % 256))
                $writer.Write([uint16]0)
                $writer.Write([uint16]1)
                $writer.Write([uint16]32)
                $writer.Write([uint32]$stream.Length)
                $writer.Write([uint32]$offset)
                $next = $writer.BaseStream.Position
                $writer.BaseStream.Position = $offset
                $writer.Write($stream.ToArray())
                $offset += $stream.Length
                $writer.BaseStream.Position = $next
            } finally {
                $stream.Dispose()
                $graphics.Dispose()
                $bitmap.Dispose()
            }
        }
    } finally { $writer.Dispose() }
    & $compiler /nologo /target:winexe /platform:anycpu /optimize+ /debug- /warnaserror+ "/win32icon:$ico" "/resource:$png,raven.png" "/out:$exe" /reference:System.dll,System.Drawing.dll,System.Windows.Forms.dll $source
    if ($LASTEXITCODE -ne 0) { throw 'Windows launcher compilation failed.' }
    Write-Output $exe
} finally {
    $image.Dispose()
    if (Test-Path -LiteralPath $ico) { Remove-Item -LiteralPath $ico }
}

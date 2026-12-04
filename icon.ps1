param($src,$dst)
Add-Type -AssemblyName System.Drawing
$i=[System.Drawing.Icon]::ExtractAssociatedIcon($src)
$i.ToBitmap().Save($dst,[System.Drawing.Imaging.ImageFormat]::Png)

$p = Start-Process "C:\t\aurum\release\aurum-app.exe" -PassThru
Start-Sleep 70
$all = Get-CimInstance Win32_Process
$ids = @($all | ? { $_.ProcessId -eq $p.Id -or $_.CommandLine -match 'com\.dokilauncher\.app' } | % ProcessId)
"ids: $ids"
$perf = Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | ? { $ids -contains $_.IDProcess }
($perf | % { "$($_.Name)=$([math]::Round($_.WorkingSetPrivate/1MB))MB" }) -join ", "
"total private MB: " + [math]::Round(($perf | Measure-Object WorkingSetPrivate -Sum).Sum/1MB)
function Cpu { ($ids | % { (Get-Process -Id $_ -EA 0).TotalProcessorTime.TotalSeconds } | Measure-Object -Sum).Sum }
$t0 = Cpu; Start-Sleep 10; $t1 = Cpu
"cpu% of one core over 10s: " + [math]::Round(($t1-$t0)/10*100,1)
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;using System.Runtime.InteropServices;
public class W{[DllImport("user32.dll")]public static extern bool GetWindowRect(IntPtr h,out R r);[DllImport("user32.dll")]public static extern bool PrintWindow(IntPtr h,IntPtr dc,uint f);
[StructLayout(LayoutKind.Sequential)]public struct R{public int l,t,r,b;}}
"@
$h = (Get-Process | ? { $ids -contains $_.Id -and $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | select -First 1)
"win: $($h.Id) '$($h.MainWindowTitle)' $($h.MainWindowHandle)"
$r = New-Object W+R; [W]::GetWindowRect($h.MainWindowHandle,[ref]$r) | Out-Null
"rect $($r.l),$($r.t),$($r.r),$($r.b)"
$bmp = New-Object System.Drawing.Bitmap ($r.r-$r.l),($r.b-$r.t)
$g=[System.Drawing.Graphics]::FromImage($bmp); $dc=$g.GetHdc(); [W]::PrintWindow($h.MainWindowHandle,$dc,2)|Out-Null; $g.ReleaseHdc($dc)
$bmp.Save($args[0],[System.Drawing.Imaging.ImageFormat]::Png)
$ids | % { Stop-Process -Id $_ -Force -EA 0 }
Start-Sleep 2
"left: " + @(Get-CimInstance Win32_Process | ? { $_.CommandLine -match 'com\.dokilauncher\.app' -or $_.Name -eq 'aurum-app.exe' }).Count

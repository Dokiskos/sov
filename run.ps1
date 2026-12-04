$p = Start-Process "C:\t\aurum\release\aurum-app.exe" -PassThru
Start-Sleep 70
$all = Get-CimInstance Win32_Process
$ids = @($p.Id); do { $n = $all | ? { $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId } | % ProcessId; $ids += $n } while ($n)
$perf = Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | ? { $ids -contains $_.IDProcess }
"procs: " + ($perf | % { "$($_.Name)=$([math]::Round($_.WorkingSetPrivate/1MB))MB" }) -join ", "
"total private MB: " + [math]::Round(($perf | Measure-Object WorkingSetPrivate -Sum).Sum/1MB)
$t0 = ($ids | % { (Get-Process -Id $_ -EA 0).TotalProcessorTime.TotalSeconds } | Measure-Object -Sum).Sum
Start-Sleep 10
$t1 = ($ids | % { (Get-Process -Id $_ -EA 0).TotalProcessorTime.TotalSeconds } | Measure-Object -Sum).Sum
"cpu% of one core over 10s: " + [math]::Round(($t1-$t0)/10*100,1)
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;using System.Runtime.InteropServices;
public class W{[DllImport("user32.dll")]public static extern bool GetWindowRect(IntPtr h,out R r);[DllImport("user32.dll")]public static extern bool PrintWindow(IntPtr h,IntPtr dc,uint f);
[StructLayout(LayoutKind.Sequential)]public struct R{public int l,t,r,b;}}
"@
$p.Refresh(); $h = $p.MainWindowHandle; "hwnd $h"
$r = New-Object W+R; [W]::GetWindowRect($h,[ref]$r) | Out-Null
$bmp = New-Object System.Drawing.Bitmap ($r.r-$r.l),($r.b-$r.t)
$g=[System.Drawing.Graphics]::FromImage($bmp); $dc=$g.GetHdc(); [W]::PrintWindow($h,$dc,2)|Out-Null; $g.ReleaseHdc($dc)
$bmp.Save($args[0],[System.Drawing.Imaging.ImageFormat]::Png)
$ids | % { Stop-Process -Id $_ -Force -EA 0 }

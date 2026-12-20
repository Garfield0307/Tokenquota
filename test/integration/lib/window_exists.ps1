param(
  [Parameter(Mandatory = $true)][string]$ClassName
)

Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class TqWindowProbe {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassNameW(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  public static bool Exists(string className) {
    bool found = false;
    EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
      if (!IsWindowVisible(hWnd)) return true;
      StringBuilder sb = new StringBuilder(256);
      GetClassNameW(hWnd, sb, 256);
      if (sb.ToString() == className) {
        found = true;
        return false;
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@

if ([TqWindowProbe]::Exists($ClassName)) {
  Write-Output 'found'
  exit 0
}
exit 1

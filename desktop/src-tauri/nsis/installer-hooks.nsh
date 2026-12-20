; TokenQuota NSIS hooks: Electron -> Tauri migration cleanup.

!macro NSIS_HOOK_PREINSTALL
  ${If} ${FileExists} "$INSTDIR\resources\app.asar"
  ${OrIf} ${FileExists} "$INSTDIR\chrome_100_percent.pak"
    ; Close running legacy Electron instance before cleanup
    !insertmacro CheckIfAppIsRunning "$INSTDIR\TokenQuota.exe" "${PRODUCTNAME}"
    DetailPrint "Legacy Electron installation detected, cleaning old files and registry entries..."
    RmDir /r "$INSTDIR\resources"
    RmDir /r "$INSTDIR\locales"
    Delete "$INSTDIR\*.dll"
    Delete "$INSTDIR\*.pak"
    Delete "$INSTDIR\*.bin"
    Delete "$INSTDIR\*.dat"
    Delete "$INSTDIR\*.json"
    Delete "$INSTDIR\LICENSE*"
    Delete "$INSTDIR\Uninstall *.exe"
    ; Legacy Electron (electron-builder) install/uninstall registry keys
    DeleteRegKey HKCU "Software\bb82ba0f-01bf-52c4-b3c8-93d8b041fc9d"
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\bb82ba0f-01bf-52c4-b3c8-93d8b041fc9d"
    ; Legacy Electron autostart value; app rewrites it on next launch
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "TokenQuota"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "TokenQuota.exe"
  ${EndIf}
!macroend

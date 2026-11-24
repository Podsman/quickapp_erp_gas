!define MUI_HEADERIMAGE_BITMAP_STRETCH "FitControl"
!define MUI_HEADERIMAGE_UNBITMAP_STRETCH "FitControl"
!define MUI_WELCOMEFINISHPAGE_BITMAP_STRETCH "FitControl"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP_STRETCH "FitControl"

!macro customWelcomePage
  !insertmacro MUI_PAGE_WELCOME
!macroend

!macro customHeader
  ManifestDPIAware true
  ManifestSupportedOS all
  SetFont "Segoe UI" 9
!macroend

!macro _xpodsCleanLocalDbBindings
  ; Ép ngữ cảnh về Current User để $APPDATA luôn trỏ đúng C:\Users\<User>\AppData\Roaming
  ; (ngay cả khi trình cài đặt chạy chế độ Per-Machine / Admin UAC khiến $APPDATA bị đổi sang ProgramData)
  SetShellVarContext current

  ; Xóa toàn bộ liên kết CSDL cục bộ & cache phiên cũ khi cài mới/gỡ bỏ
  ; (KHÔNG xóa Registry HKCU\Software\xPods ERP Dynamic chứa sổ dùng thử 30 ngày theo HWID)
  Delete "$APPDATA\quickapp-desktop\cloud-config.json"
  Delete "$APPDATA\quickapp-desktop\supabase-secret.enc"
  Delete "$APPDATA\quickapp-desktop\tenant-profile.json"
  Delete "$APPDATA\quickapp-desktop\tenant-provisioning.json"
  Delete "$APPDATA\quickapp-desktop\activation-cache.enc"
  Delete "$APPDATA\quickapp-desktop\install-state.json"
  RMDir /r "$APPDATA\quickapp-desktop\Local Storage"
  RMDir /r "$APPDATA\quickapp-desktop\Session Storage"

  Delete "$APPDATA\xPods ERP Dynamic\cloud-config.json"
  Delete "$APPDATA\xPods ERP Dynamic\supabase-secret.enc"
  Delete "$APPDATA\xPods ERP Dynamic\tenant-profile.json"
  Delete "$APPDATA\xPods ERP Dynamic\tenant-provisioning.json"
  Delete "$APPDATA\xPods ERP Dynamic\activation-cache.enc"
  Delete "$APPDATA\xPods ERP Dynamic\install-state.json"
  RMDir /r "$APPDATA\xPods ERP Dynamic\Local Storage"
  RMDir /r "$APPDATA\xPods ERP Dynamic\Session Storage"

  ${if} $installMode == "all"
    SetShellVarContext all
  ${endIf}
!macroend

!macro customInstall
  !insertmacro _xpodsCleanLocalDbBindings

  ; Ghi dấu mốc cài đặt mới để Electron Main Process tự động reset liên kết CSDL cũ
  ; cho đúng user Windows mở app (kể cả khi installer chạy bằng tài khoản Admin khác)
  CreateDirectory "$INSTDIR\resources"
  System::Call 'kernel32::GetTickCount() i .r1'
  FileOpen $0 "$INSTDIR\resources\install-marker.txt" w
  ${if} $0 != ""
    FileWrite $0 "${__DATE__}-${__TIME__}-$1"
    FileClose $0
  ${endIf}
!macroend

!macro customUnInstall
  !insertmacro _xpodsCleanLocalDbBindings
  Delete "$INSTDIR\resources\install-marker.txt"
!macroend

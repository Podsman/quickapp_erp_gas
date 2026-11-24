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
  ; Xóa toàn bộ liên kết CSDL cục bộ & cache phiên cũ khi cài mới/gỡ bỏ
  ; (KHÔNG xóa Registry HKCU\Software\xPods ERP Dynamic chứa sổ dùng thử 30 ngày theo HWID)
  Delete "$APPDATA\quickapp-desktop\cloud-config.json"
  Delete "$APPDATA\quickapp-desktop\supabase-secret.enc"
  Delete "$APPDATA\quickapp-desktop\tenant-profile.json"
  Delete "$APPDATA\quickapp-desktop\tenant-provisioning.json"
  Delete "$APPDATA\quickapp-desktop\activation-cache.enc"
  RMDir /r "$APPDATA\quickapp-desktop\Local Storage"
  RMDir /r "$APPDATA\quickapp-desktop\Session Storage"

  Delete "$APPDATA\xPods ERP Dynamic\cloud-config.json"
  Delete "$APPDATA\xPods ERP Dynamic\supabase-secret.enc"
  Delete "$APPDATA\xPods ERP Dynamic\tenant-profile.json"
  Delete "$APPDATA\xPods ERP Dynamic\tenant-provisioning.json"
  Delete "$APPDATA\xPods ERP Dynamic\activation-cache.enc"
  RMDir /r "$APPDATA\xPods ERP Dynamic\Local Storage"
  RMDir /r "$APPDATA\xPods ERP Dynamic\Session Storage"
!macroend

!macro customInstall
  !insertmacro _xpodsCleanLocalDbBindings
!macroend

!macro customUnInstall
  !insertmacro _xpodsCleanLocalDbBindings
!macroend

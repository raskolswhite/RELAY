!macro customUnInit
  ${ifNot} ${isUpdated}
    IfFileExists "$INSTDIR\${APP_EXECUTABLE_FILENAME}" relay_restore_before_uninstall relay_uninstall_without_app

    relay_restore_before_uninstall:
      ClearErrors
      ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --relay-uninstall-restore' $0
      ${if} ${Errors}
        MessageBox MB_OK|MB_ICONSTOP "Relay could not start its uninstall restore check. Uninstall has been cancelled so pending changes and startup settings can be reviewed."
        SetErrorLevel 1
        Quit
      ${endIf}
      ${if} $0 != 0
        SetErrorLevel 1
        Quit
      ${endIf}
      Goto relay_remove_startup_fallback

    relay_uninstall_without_app:
      MessageBox MB_YESNO|MB_ICONEXCLAMATION "Relay is not available to restore pending changes or remove its sign-in startup entry. Continue uninstalling anyway?" /SD IDNO IDYES relay_remove_startup_fallback
      SetErrorLevel 1
      Quit

    relay_remove_startup_fallback:
      DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Relay"
  ${endIf}
!macroend

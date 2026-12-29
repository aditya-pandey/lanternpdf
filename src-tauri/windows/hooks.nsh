; Makes Lantern PDF one of the apps that Windows offers for PDFs, for this person only.
; It never takes over from another app: only the person can choose that, in Settings.
; `src/opener.rs` uses the same names.

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "Software\Classes\LanternPDF.pdf" "" "PDF document"
  WriteRegStr HKCU "Software\Classes\LanternPDF.pdf\DefaultIcon" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr HKCU "Software\Classes\LanternPDF.pdf\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
  WriteRegStr HKCU "Software\Classes\.pdf\OpenWithProgids" "LanternPDF.pdf" ""
  WriteRegStr HKCU "Software\Lantern PDF\Capabilities" "ApplicationName" "Lantern PDF"
  WriteRegStr HKCU "Software\Lantern PDF\Capabilities" "ApplicationDescription" "Read, scan, arrange, black out and shrink PDFs."
  WriteRegStr HKCU "Software\Lantern PDF\Capabilities\FileAssociations" ".pdf" "LanternPDF.pdf"
  WriteRegStr HKCU "Software\RegisteredApplications" "Lantern PDF" "Software\Lantern PDF\Capabilities"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue HKCU "Software\RegisteredApplications" "Lantern PDF"
  DeleteRegKey HKCU "Software\Lantern PDF\Capabilities"
  DeleteRegKey /ifempty HKCU "Software\Lantern PDF"
  DeleteRegValue HKCU "Software\Classes\.pdf\OpenWithProgids" "LanternPDF.pdf"
  DeleteRegKey HKCU "Software\Classes\LanternPDF.pdf"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

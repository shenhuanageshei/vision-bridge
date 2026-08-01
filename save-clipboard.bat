@echo off
REM Save Windows clipboard image to disk for vision-bridge analysis
powershell -ExecutionPolicy Bypass -NoProfile -c ^
  "Add-Type -AssemblyName System.Windows.Forms; ^
   if (-not [System.Windows.Forms.Clipboard]::ContainsImage()) { ^
     Write-Error 'Clipboard has no image. Use Win+Shift+S first.'; exit 1 ^
   }; ^
   $img = [System.Windows.Forms.Clipboard]::GetImage(); ^
   $path = '%1'; ^
   if (-not $path) { $path = 'd:\workspace\vision-bridge\cap.png' }; ^
   $img.Save($path, [System.Drawing.Imaging.ImageFormat]::Png); ^
   Write-Output ('Saved: ' + $path)"

# Test window for stage 3.5-7 (typing into apps). Only this window, never the user's apps, is
# typed into by hand checks. It writes what it holds so a check can read it back:
#   <Out>       the text box's text (UTF-8), on every change
#   <Out>.log   a line per Enter key, per focus change, and "hwnd <n>" when shown
# Ctrl+F focuses the text box, Ctrl+K the password box, Esc the button (the helper's chord keys).
# Run: powershell -NoProfile -STA -ExecutionPolicy Bypass -File input-test-window.ps1 -Out C:\...\out.txt
param([Parameter(Mandatory = $true)][string]$Out)

Add-Type -AssemblyName System.Windows.Forms
$utf8 = New-Object System.Text.UTF8Encoding $false
[System.IO.File]::WriteAllText($Out, '', $utf8)
[System.IO.File]::WriteAllText("$Out.log", '', $utf8)
function Write-Log([string]$line) { [System.IO.File]::AppendAllText("$Out.log", $line + [Environment]::NewLine, $utf8) }

$form = New-Object System.Windows.Forms.Form
$form.Text = 'HARU-TEST-WIN'
$form.Width = 520
$form.Height = 220
$form.StartPosition = 'CenterScreen'
$form.KeyPreview = $true

$text = New-Object System.Windows.Forms.TextBox
$text.Name = 'message'
$text.AccessibleName = 'Message'
$text.ImeMode = [System.Windows.Forms.ImeMode]::Hangul
$text.SetBounds(12, 12, 480, 24)

$pass = New-Object System.Windows.Forms.TextBox
$pass.Name = 'password'
$pass.AccessibleName = 'Password'
$pass.UseSystemPasswordChar = $true
$pass.SetBounds(12, 48, 480, 24)

$button = New-Object System.Windows.Forms.Button
$button.Name = 'button'
$button.Text = 'Shuffle'
$button.SetBounds(12, 84, 120, 32)
$button.Add_Click({ Write-Log 'click Shuffle' })

$form.Controls.AddRange(@($text, $pass, $button))
$text.Add_TextChanged({ [System.IO.File]::WriteAllText($Out, $text.Text, $utf8) })
foreach ($c in @($text, $pass, $button)) {
  $c.Add_GotFocus({ param($s, $e) $form.Text = 'HARU-TEST-WIN|focus=' + $s.Name; Write-Log ('focus ' + $s.Name) })
}
$form.Add_KeyDown({
  param($s, $e)
  if ($e.KeyCode -eq 'Return') { Write-Log 'ENTER' }
  elseif ($e.Control -and $e.KeyCode -eq 'F') { $text.Focus() | Out-Null; $e.SuppressKeyPress = $true }
  elseif ($e.Control -and $e.KeyCode -eq 'K') { $pass.Focus() | Out-Null; $e.SuppressKeyPress = $true }
  elseif ($e.KeyCode -eq 'Escape') { $button.Focus() | Out-Null; $e.SuppressKeyPress = $true }
})
$form.Add_Shown({ Write-Log ('hwnd ' + $form.Handle.ToInt64()); $text.Focus() | Out-Null })
[System.Windows.Forms.Application]::Run($form)

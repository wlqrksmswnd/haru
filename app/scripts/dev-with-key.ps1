# setx로 넣은 사용자 환경 변수는 이미 열린 터미널에 반영되지 않는다.
# 이 스크립트는 레지스트리에서 ANTHROPIC_API_KEY를 다시 읽어 온 뒤 하루를 개발 모드로 켠다.
$key = [Environment]::GetEnvironmentVariable('ANTHROPIC_API_KEY', 'User')
if ($key) {
  $env:ANTHROPIC_API_KEY = $key
  Write-Host '[dev-with-key] ANTHROPIC_API_KEY loaded'
} else {
  Write-Host '[dev-with-key] ANTHROPIC_API_KEY not set (AI disabled)'
}
Set-Location (Split-Path $PSScriptRoot -Parent)
npm run dev

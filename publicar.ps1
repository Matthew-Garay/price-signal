# Sube a GitHub todos los cambios de este proyecto en un solo paso.
# Uso (desde PowerShell, dentro de la carpeta del proyecto):
#   .\publicar.ps1 "Describe el cambio"
# Si no hay cambios, no hace nada.

param(
    [string]$Mensaje = "Actualizar Monitor de precios"
)

Set-Location $PSScriptRoot

git add -A
if (-not (git status --porcelain)) {
    Write-Host "No hay cambios que subir."
    exit 0
}

git commit -m $Mensaje
if ($LASTEXITCODE -ne 0) { Write-Host "No se pudo crear el commit."; exit 1 }

git pull --rebase origin main
if ($LASTEXITCODE -ne 0) {
    Write-Host "Hay conflictos con GitHub. Resuélvelos y vuelve a ejecutar el script."
    exit 1
}

git push origin main
if ($LASTEXITCODE -ne 0) { Write-Host "No se pudo subir a GitHub."; exit 1 }

git log --oneline -1
Write-Host "Listo: cambios subidos a GitHub."

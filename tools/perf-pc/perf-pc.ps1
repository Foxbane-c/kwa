<#
.SYNOPSIS
  Surveillance et allègement du PC pendant les sessions Claude Code.

.DESCRIPTION
  perf-pc etat                      Photo : RAM libre, CPU, engagement mémoire, gros processus, serveurs de dev, navigateurs Playwright, conteneurs Docker.
  perf-pc veille [-RamMo 600] [-Cpu 90] [-Secondes 30] [-Duree 1800]
                                    Boucle : une ligne d'alerte quand la RAM libre reste sous le seuil pendant deux relevés,
                                    ou le CPU au-dessus du seuil pendant quatre ; silence sinon. S'arrête après -Duree secondes (0 = sans fin).
  perf-pc serveurs                  Serveurs de dev Nuxt/Vite/Next en cours (port, mémoire, dossier).
  perf-pc stop -Port 3010           Arrête le serveur de dev qui écoute sur ce port (rien d'autre).
  perf-pc navigateurs               Navigateurs Playwright/Chrome pilotés : parent vivant ou orphelin, mémoire.
  perf-pc orphelins                 Arrête les navigateurs Playwright dont le parent est mort (jamais ceux d'un agent vivant).
  perf-pc docker                    Conteneurs en cours avec leur ancienneté.
  perf-pc sentinelle [-Boucle] [-Secondes 60]
                                    Écrit l'état de charge dans ~/.kwa/charge.json (RAM, engagement, processus claude,
                                    serveurs de dev par port et dépôt, navigateurs Playwright, niveau ok / tendu / sature
                                    avec ses seuils). -Boucle le réécrit toutes les -Secondes secondes, sans fin.
                                    Le hook Kwa load-context lit ce fichier ; `perf-pc etat` le met aussi à jour.

  Sortie texte, une information par ligne, utilisable par une personne ou par un agent (Bash : `perf-pc etat`).
#>
[CmdletBinding()]
param(
  [Parameter(Position = 0)]
  [ValidateSet('etat', 'veille', 'serveurs', 'stop', 'navigateurs', 'orphelins', 'docker', 'sentinelle', 'aide')]
  [string]$Commande = 'etat',
  [int]$RamMo = 600,
  [int]$Cpu = 90,
  [int]$Secondes = 30,
  [int]$Duree = 1800,
  [int]$Port = 0,
  [switch]$Boucle
)

# Seuils de la sentinelle, écrits dans charge.json pour que le lecteur sache d'où vient le niveau.
# Repères du 2026-12-06 : à 64 Go engagés sur 77, Python mettait 26 s à démarrer et les hooks étaient sautés.
$SeuilTendu  = @{ ram_libre_mo = 2500; engagement_pct = 75 }
$SeuilSature = @{ ram_libre_mo = 1000; engagement_pct = 88 }
$ChargeJson  = Join-Path $HOME '.kwa\charge.json'

$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Get-Memoire {
  $o = Get-CimInstance Win32_OperatingSystem
  [pscustomobject]@{
    LibreMo   = [math]::Round($o.FreePhysicalMemory / 1024)
    TotalMo   = [math]::Round($o.TotalVisibleMemorySize / 1024)
    CommitGo  = [math]::Round(($o.TotalVirtualMemorySize - $o.FreeVirtualMemory) / 1MB, 1)
    LimiteGo  = [math]::Round($o.TotalVirtualMemorySize / 1MB, 1)
    Cpu       = (Get-CimInstance Win32_Processor | Measure-Object LoadPercentage -Average).Average
  }
}

function Get-Serveurs {
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -match 'nuxt(\.mjs)?\b.*\bdev\b|vite\b|next\b.*\bdev\b|nuxi\b.*\bdev\b' } |
    ForEach-Object {
      $port = if ($_.CommandLine -match '--port[= ](\d+)') { $Matches[1] } else { '?' }
      # le dépôt : le dossier qui contient node_modules dans la ligne de commande (node …\<dépôt>\node_modules\nuxt\…)
      $depot = if ($_.CommandLine -match '([A-Za-z]:\\[^"]*?)\\node_modules\\') { $Matches[1] } else { '' }
      [pscustomobject]@{ Pid = $_.ProcessId; Port = $port; Mo = [math]::Round($_.WorkingSetSize / 1MB); Depuis = $_.CreationDate.ToString('HH:mm'); Depot = $depot; Commande = ($_.CommandLine -replace '^.*?node(\.exe)?"?\s*', '') }
    }
}

function Get-Niveau([int]$LibreMo, [double]$EngagementPct) {
  if ($LibreMo -lt $SeuilSature.ram_libre_mo -or $EngagementPct -ge $SeuilSature.engagement_pct) { return 'sature' }
  if ($LibreMo -lt $SeuilTendu.ram_libre_mo -or $EngagementPct -ge $SeuilTendu.engagement_pct) { return 'tendu' }
  'ok'
}

function Write-Charge {
  $m = Get-Memoire
  $pct = if ($m.LimiteGo -gt 0) { [math]::Round(100 * $m.CommitGo / $m.LimiteGo) } else { 0 }
  $serveurs = @(Get-Serveurs | ForEach-Object { [ordered]@{ port = $_.Port; pid = $_.Pid; mo = $_.Mo; depot = $_.Depot; depuis = $_.Depuis } })
  $doublons = @($serveurs | Where-Object { $_.depot } | Group-Object depot | Where-Object { $_.Count -gt 1 } | ForEach-Object {
      [ordered]@{ depot = $_.Name; ports = @($_.Group | ForEach-Object { $_.port }) } })
  $navigateurs = @(Get-Navigateurs | Where-Object { $_.Pilote -eq 'playwright' } | ForEach-Object { [ordered]@{ pid = $_.Pid; etat = $_.Etat; mo = $_.Mo; depuis = $_.Depuis } })
  $charge = [ordered]@{
    horodatage     = (Get-Date).ToString('o')
    niveau         = Get-Niveau $m.LibreMo $pct
    ram            = [ordered]@{ libre_mo = $m.LibreMo; total_mo = $m.TotalMo; engage_go = $m.CommitGo; limite_go = $m.LimiteGo; engagement_pct = $pct }
    cpu_pct        = $m.Cpu
    claude         = [ordered]@{ processus = @(Get-Process -Name claude).Count }
    serveurs       = $serveurs
    serveurs_en_double = $doublons
    navigateurs    = $navigateurs
    seuils         = [ordered]@{ tendu = $SeuilTendu; sature = $SeuilSature; regle = 'sature si RAM libre < sature.ram_libre_mo ou engagement >= sature.engagement_pct ; tendu de même avec les seuils tendu ; ok sinon' }
  }
  New-Item -ItemType Directory -Force (Split-Path $ChargeJson) | Out-Null
  $tmp = "$ChargeJson.tmp"
  [IO.File]::WriteAllText($tmp, ($charge | ConvertTo-Json -Depth 5), (New-Object Text.UTF8Encoding $false))
  Move-Item -Force $tmp $ChargeJson
  $charge
}

function Get-Navigateurs {
  $all = Get-CimInstance Win32_Process
  $ids = $all | ForEach-Object { $_.ProcessId }
  $all | Where-Object { $_.Name -match '^(chrome|msedge|chromium|headless_shell)\.exe$' -and $_.CommandLine -notmatch '--type=' } |
    ForEach-Object {
      $main = $_
      $famille = $all | Where-Object { $_.ParentProcessId -eq $main.ProcessId -or $_.ProcessId -eq $main.ProcessId }
      [pscustomobject]@{
        Pid     = $main.ProcessId
        Parent  = $main.ParentProcessId
        Etat    = if ($ids -contains $main.ParentProcessId) { 'vivant' } else { 'ORPHELIN' }
        Mo      = [math]::Round(($famille | Measure-Object WorkingSetSize -Sum).Sum / 1MB)
        Depuis  = $main.CreationDate.ToString('HH:mm')
        Pilote  = if ($main.CommandLine -match 'ms-playwright|--remote-debugging-pipe|--enable-automation') { 'playwright' } else { 'utilisateur' }
      }
    }
}

function Show-Etat {
  $m = Get-Memoire
  "RAM libre : $($m.LibreMo) Mo sur $($m.TotalMo) · CPU : $($m.Cpu) % · engagement : $($m.CommitGo) / $($m.LimiteGo) Go"
  ''
  'Processus les plus lourds :'
  Get-Process | Group-Object ProcessName | ForEach-Object {
    [pscustomobject]@{ Nom = $_.Name; N = $_.Count; Mo = [math]::Round(($_.Group | Measure-Object WorkingSet64 -Sum).Sum / 1MB) }
  } | Sort-Object Mo -Descending | Select-Object -First 8 | ForEach-Object { '  {0,-22} {1,3} proc  {2,6} Mo' -f $_.Nom, $_.N, $_.Mo }
  ''
  'Serveurs de dev :'
  $s = @(Get-Serveurs)
  if ($s.Count -eq 0) { '  aucun' } else { $s | ForEach-Object { '  port {0,-5} {1,5} Mo  depuis {2}  pid {3}' -f $_.Port, $_.Mo, $_.Depuis, $_.Pid } }
  ''
  'Navigateurs pilotés :'
  $n = @(Get-Navigateurs | Where-Object { $_.Pilote -eq 'playwright' })
  if ($n.Count -eq 0) { '  aucun' } else { $n | ForEach-Object { '  pid {0,-6} {1,-8} {2,5} Mo  depuis {3}' -f $_.Pid, $_.Etat, $_.Mo, $_.Depuis } }
  ''
  'Conteneurs Docker :'
  $d = @(docker ps --format '{{.Names}}  ({{.Status}})' 2>$null)
  if ($d.Count -gt 0) { $d | ForEach-Object { "  $_" } } else { '  aucun ou Docker arrêté' }
}

switch ($Commande) {
  'aide' { Get-Help $MyInvocation.MyCommand.Path -Detailed | Out-String }
  'etat' { Show-Etat; Write-Charge | Out-Null; "charge : $ChargeJson" }
  'sentinelle' {
    while ($true) {
      $c = Write-Charge
      "{0:HH:mm:ss} niveau {1} · RAM libre {2} Mo · engagement {3} % · claude {4} · serveurs {5} · navigateurs {6} → {7}" -f (Get-Date), $c.niveau, $c.ram.libre_mo, $c.ram.engagement_pct, $c.claude.processus, $c.serveurs.Count, $c.navigateurs.Count, $ChargeJson
      if (-not $Boucle) { break }
      Start-Sleep -Seconds ([math]::Max($Secondes, 10))
    }
  }
  'serveurs' {
    $s = @(Get-Serveurs)
    if ($s.Count -eq 0) { 'aucun serveur de dev' } else { $s | ForEach-Object { 'port {0,-5} {1,5} Mo  depuis {2}  pid {3}  {4}' -f $_.Port, $_.Mo, $_.Depuis, $_.Pid, $_.Commande } }
  }
  'stop' {
    if ($Port -le 0) { 'préciser -Port <numéro>'; exit 2 }
    $cibles = @(Get-Serveurs | Where-Object { $_.Port -eq "$Port" })
    if ($cibles.Count -eq 0) { "aucun serveur de dev sur le port $Port"; exit 1 }
    $cibles | ForEach-Object { Stop-Process -Id $_.Pid -Force; "arrêté : port $($_.Port), pid $($_.Pid), $($_.Mo) Mo" }
  }
  'navigateurs' {
    $n = @(Get-Navigateurs)
    if ($n.Count -eq 0) { 'aucun navigateur' } else { $n | ForEach-Object { 'pid {0,-6} parent {1,-6} {2,-8} {3,-11} {4,5} Mo  depuis {5}' -f $_.Pid, $_.Parent, $_.Etat, $_.Pilote, $_.Mo, $_.Depuis } }
  }
  'orphelins' {
    $o = @(Get-Navigateurs | Where-Object { $_.Etat -eq 'ORPHELIN' -and $_.Pilote -eq 'playwright' })
    if ($o.Count -eq 0) { 'aucun navigateur orphelin' } else {
      $o | ForEach-Object { Stop-Process -Id $_.Pid -Force; "arrêté : navigateur orphelin pid $($_.Pid), $($_.Mo) Mo" }
    }
  }
  'docker' { docker ps --format '{{.Names}}  {{.Status}}  {{.Image}}' 2>$null }
  'veille' {
    $debut = Get-Date; $bas = 0; $chaud = 0
    "veille : alerte si RAM libre < $RamMo Mo pendant 2 relevés ou CPU > $Cpu % pendant 4, relevé toutes les $Secondes s"
    while ($true) {
      $m = Get-Memoire
      if ($m.LibreMo -lt $RamMo) { $bas++ } else { $bas = 0 }
      if ($m.Cpu -gt $Cpu) { $chaud++ } else { $chaud = 0 }
      if ($bas -ge 2) { "{0:HH:mm} RAM basse : {1} Mo libres, CPU {2} %" -f (Get-Date), $m.LibreMo, $m.Cpu; $bas = 0 }
      if ($chaud -ge 4) { "{0:HH:mm} CPU haut : {1} % depuis {2} s, RAM libre {3} Mo" -f (Get-Date), $m.Cpu, (4 * $Secondes), $m.LibreMo; $chaud = 0 }
      if ($Duree -gt 0 -and ((Get-Date) - $debut).TotalSeconds -ge $Duree) { 'fin de veille'; break }
      Start-Sleep -Seconds $Secondes
    }
  }
}

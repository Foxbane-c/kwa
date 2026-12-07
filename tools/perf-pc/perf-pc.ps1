<#
.SYNOPSIS
  Surveillance et allègement du PC pendant les sessions Claude Code.

.DESCRIPTION
  perf-pc etat                      Photo : RAM, CPU, engagement, gros processus, serveurs de dev, sessions Claude,
                                    navigateurs Playwright, créneaux lourds, Docker et VM WSL. Met aussi charge.json à jour.
  perf-pc serveurs                  Serveurs de dev Nuxt/Vite/Next, un par arbre de processus : port, mémoire de tout
                                    l'arbre, dépôt ou worktree du dossier courant de la racine, session propriétaire.
  perf-pc stop -Port 3010           Arrête tout l'arbre du serveur de dev de ce port, puis vérifie que les processus
                                    sont morts et le port libre. Code 0 si vérifié, 1 si rien sur ce port, 4 si l'arrêt a échoué.
  perf-pc sessions                  Sessions Claude Code : mémoire de chaque session, de ses serveurs MCP et navigateurs.
  perf-pc navigateurs               Navigateurs Playwright/Chrome pilotés : parent vivant ou orphelin, mémoire.
  perf-pc orphelins                 Arrête les navigateurs Playwright dont le parent est mort (jamais ceux d'un agent vivant).
  perf-pc docker                    Conteneurs, mémoire de la VM WSL, connexions des sessions aux conteneurs ; propose
                                    `wsl --shutdown` seulement si aucun conteneur ne sert. N'arrête jamais rien.
  perf-pc worktrees [-Racine <dossier>]
                                    Worktrees des projets (<projet>\.claude\worktrees\*) : taille, dernière activité,
                                    modifications, usage par une session. Propose un nettoyage, ne supprime jamais.
  perf-pc reserver -Profil audit [-Minutes 50] [-Quoi "texte"]
                                    Réserve le créneau lourd (un seul à la fois sur la machine). Code 3 si refusé.
  perf-pc liberer [-Id <id>]        Libère sa réservation (celle du dépôt courant par défaut).
  perf-pc creneaux                  Réservations actives.
  perf-pc veille [-RamMo 600] [-Cpu 90] [-Secondes 30] [-Duree 1800]
                                    Une ligne quand la RAM libre passe sous le seuil (deux relevés de suite) et une quand
                                    elle remonte ; de même pour le CPU (quatre relevés). Chaque ligne part tout de suite.
  perf-pc sentinelle [-Boucle] [-Secondes 60]
                                    Écrit ~/.kwa/charge.json (niveau ok / tendu / sature et ses seuils, RAM, sessions,
                                    serveurs, navigateurs, créneaux). Lu par le hook Kwa load-context et le mod kwa-activity.

  Relevés simulés pour les tests : PERF_PC_PROCESSUS (JSON des processus), PERF_PC_RAM (libre,total,engageGo,limiteGo,cpu),
  PERF_PC_RELEVES (un « libreMo cpu » par ligne pour la veille), PERF_PC_PORTS (JSON port → pid), PERF_PC_KWA (dossier
  à la place de ~/.kwa), PERF_PC_QUI (dossier du demandeur d'un créneau). En simulation, rien n'est jamais arrêté.
#>
[CmdletBinding()]
param(
  [Parameter(Position = 0)]
  [ValidateSet('etat', 'veille', 'serveurs', 'stop', 'sessions', 'navigateurs', 'orphelins', 'docker', 'worktrees',
    'reserver', 'liberer', 'creneaux', 'sentinelle', 'aide')]
  [string]$Commande = 'etat',
  [int]$RamMo = 600,
  [int]$Cpu = 90,
  [int]$Secondes = 30,
  [int]$Duree = 1800,
  [int]$Port = 0,
  [switch]$Boucle,
  [string]$Profil = '',
  [int]$Minutes = 0,
  [string]$Quoi = '',
  [string]$Id = '',
  [string]$Racine = ''
)

# Seuils de la sentinelle, écrits dans charge.json pour que le lecteur sache d'où vient le niveau.
# Repères du 2026-12-06 : à 64 Go engagés sur 77, Python mettait 26 s à démarrer et les hooks étaient sautés.
$SeuilTendu  = @{ ram_libre_mo = 2500; engagement_pct = 75 }
$SeuilSature = @{ ram_libre_mo = 1000; engagement_pct = 88 }
$Kwa         = if ($env:PERF_PC_KWA) { $env:PERF_PC_KWA } else { Join-Path $HOME '.kwa' }
$ChargeJson  = Join-Path $Kwa 'charge.json'
$DossierCreneaux = Join-Path $Kwa 'creneaux'
$Simulation  = [bool]$env:PERF_PC_PROCESSUS
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
# Une simulation à moitié agirait sur le réel : processus simulés mais vrai ~/.kwa (charge.json, créneaux écrasés), ou
# vrais processus avec une fausse table de ports. Les deux sont refusés.
if ($Simulation -and -not $env:PERF_PC_KWA) { [Console]::Out.WriteLine('PERF_PC_PROCESSUS sans PERF_PC_KWA : refusé, la simulation écrirait dans le vrai ~/.kwa'); exit 2 }
if (-not $Simulation -and ($env:PERF_PC_PORTS -or $env:PERF_PC_RAM -or $env:PERF_PC_QUI)) { [Console]::Out.WriteLine('PERF_PC_PORTS, PERF_PC_RAM ou PERF_PC_QUI sans PERF_PC_PROCESSUS : refusé, relevés simulés et processus réels mêlés'); exit 2 }

# Profils de créneau lourd : mémoire de pointe et durée. Estimés le 2026-12-07 d'après la nuit du 06 (serveur Nuxt de
# dev 2,2 à 2,9 Go, navigateur Playwright 0,2 à 1,7 Go, audit Puppeteer de 50 min) ; à étalonner, pas une mesure.
$Profils = [ordered]@{
  audit   = @{ mo = 3000; minutes = 60; quoi = 'audit Puppeteer' }
  recette = @{ mo = 3500; minutes = 45; quoi = 'serveur de dev et navigateur de recette' }
  e2e     = @{ mo = 2500; minutes = 30; quoi = 'suite e2e' }
  build   = @{ mo = 2500; minutes = 20; quoi = 'build de production' }
  tests   = @{ mo = 1500; minutes = 20; quoi = 'suite de tests unitaires' }
}
$MargeMo = 1500
$DureeMaxMinutes = 120

$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
# Le binaire suivi de sa sous-commande, pas un mot n'importe où : un worktree « vite-demo » ou un chemin « next…dev »
# ne font pas d'un eslint ou d'un MCP un serveur de dev.
$DevMotif = '(?:^|[\\/\s"])(?:nuxi|nuxt|next)(?:\.mjs|\.cmd)?"?\s+dev\b|(?:^|[\\/\s"])vite(?:\.js|\.cmd)?"?(?:\s+(?:dev|serve)\b|\s+--port\b|\s*$)'

# Une ligne envoyée tout de suite : un lecteur qui suit la sortie ligne à ligne (outil Monitor) la reçoit sans attendre.
function Dire([string]$Texte) { [Console]::Out.WriteLine($Texte); [Console]::Out.Flush() }

function Get-Memoire {
  if ($env:PERF_PC_RAM) {
    $v = $env:PERF_PC_RAM -split ','
    return [pscustomobject]@{ LibreMo = [int]$v[0]; TotalMo = [int]$v[1]; CommitGo = [double]$v[2]; LimiteGo = [double]$v[3]; Cpu = [int]$v[4] }
  }
  $o = Get-CimInstance Win32_OperatingSystem
  [pscustomobject]@{
    LibreMo   = [math]::Round($o.FreePhysicalMemory / 1024)
    TotalMo   = [math]::Round($o.TotalVisibleMemorySize / 1024)
    CommitGo  = [math]::Round(($o.TotalVirtualMemorySize - $o.FreeVirtualMemory) / 1MB, 1)
    LimiteGo  = [math]::Round($o.TotalVirtualMemorySize / 1MB, 1)
    Cpu       = (Get-CimInstance Win32_Processor | Measure-Object LoadPercentage -Average).Average
  }
}

# ---------------------------------------------------------------- processus : une photo, un index, des arbres

function Get-Instantane {
  if ($Simulation) {
    $raw = Get-Content -Raw -Encoding UTF8 $env:PERF_PC_PROCESSUS | ConvertFrom-Json
    return @($raw | ForEach-Object {
        [pscustomobject]@{ Pid = [int]$_.pid; Parent = [int]$_.parent; Nom = [string]$_.nom; Commande = [string]$_.commande
          Mo = [double]$_.mo; Debut = [datetime]$_.debut; Cwd = [string]$_.cwd } })
  }
  @(Get-CimInstance Win32_Process | ForEach-Object {
      [pscustomobject]@{ Pid = [int]$_.ProcessId; Parent = [int]$_.ParentProcessId; Nom = [string]$_.Name
        Commande = [string]$_.CommandLine; Mo = [math]::Round($_.WorkingSetSize / 1MB); Debut = $_.CreationDate; Cwd = $null } })
}

$Script:Photo = $null
function Use-Photo {
  if ($Script:Photo) { return }
  $liste = Get-Instantane
  $parId = @{}; $enfants = @{}
  foreach ($p in $liste) { $parId[$p.Pid] = $p }
  foreach ($p in $liste) {
    $parent = $parId[$p.Parent]
    # un pid parent réutilisé par un processus plus jeune n'est pas le parent : l'orphelin n'est rattaché à personne
    if ($parent -and $p.Pid -ne $p.Parent -and $parent.Debut -le $p.Debut) {
      if (-not $enfants.ContainsKey($p.Parent)) { $enfants[$p.Parent] = New-Object System.Collections.ArrayList }
      [void]$enfants[$p.Parent].Add($p)
    }
  }
  $Script:Photo = @{ Liste = $liste; ParId = $parId; Enfants = $enfants }
}

function Get-Parent($p) {
  $parent = $Script:Photo.ParId[$p.Parent]
  if ($parent -and $p.Pid -ne $p.Parent -and $parent.Debut -le $p.Debut) { return $parent }
  $null
}

function Get-Descendants([int]$RacinePid, [scriptblock]$Arret = { $false }) {
  $vus = @{ $RacinePid = $true }; $file = New-Object System.Collections.Queue; $file.Enqueue($RacinePid)
  while ($file.Count) {
    $id = $file.Dequeue()
    foreach ($e in @($Script:Photo.Enfants[$id])) {
      if (-not $e -or $vus.ContainsKey($e.Pid)) { continue }
      $vus[$e.Pid] = $true
      if (& $Arret $e) { continue }
      $e
      $file.Enqueue($e.Pid)
    }
  }
}

$Script:CwdPret = $false
function Get-Cwd($p) {
  if ($p.Cwd -or $Simulation) { return [string]$p.Cwd }
  if (-not $Script:CwdPret) {
    $Script:CwdPret = $true
    # Le dossier courant d'un autre processus n'est exposé ni par CIM ni par Get-Process : on le lit dans son PEB
    # (Process Environment Block), en lecture seule, pour les processus 64 bits de la même personne.
    try {
      Add-Type -ErrorAction Stop -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class PerfPcCwd {
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int c, byte[] info, int len, out int ret);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int a, bool i, int pid);
  [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr h, IntPtr addr, byte[] buf, IntPtr size, out IntPtr read);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  static byte[] Read(IntPtr h, long addr, int n) { var b = new byte[n]; IntPtr r; return ReadProcessMemory(h, new IntPtr(addr), b, new IntPtr(n), out r) ? b : null; }
  public static string Get(int pid) {
    if (IntPtr.Size != 8) return null;
    IntPtr h = OpenProcess(0x0410, false, pid);
    if (h == IntPtr.Zero) return null;
    try {
      var pbi = new byte[48]; int ret;
      if (NtQueryInformationProcess(h, 0, pbi, pbi.Length, out ret) != 0) return null;
      var pp = Read(h, BitConverter.ToInt64(pbi, 8) + 0x20, 8); if (pp == null) return null;
      var us = Read(h, BitConverter.ToInt64(pp, 0) + 0x38, 16); if (us == null) return null;
      int len = BitConverter.ToUInt16(us, 0); if (len == 0 || len > 4096) return null;
      var s = Read(h, BitConverter.ToInt64(us, 8), len); if (s == null) return null;
      return Encoding.Unicode.GetString(s).TrimEnd((char)92);
    } finally { CloseHandle(h); }
  }
}
'@
    } catch { }
  }
  if (-not ('PerfPcCwd' -as [type])) { return '' }
  $c = [PerfPcCwd]::Get($p.Pid)
  $p.Cwd = if ($c) { $c } else { '' }
  $p.Cwd
}

# Le dépôt ou worktree d'un dossier : le premier parent qui contient .git (dossier dans un dépôt, fichier dans un worktree).
function Get-Depot([string]$Dossier) {
  if (-not $Dossier) { return '' }
  $d = $Dossier
  while ($d) {
    if (Test-Path -LiteralPath (Join-Path $d '.git')) { return $d }
    $p = Split-Path -Parent $d
    if (-not $p -or $p -eq $d) { break }
    $d = $p
  }
  $Dossier
}

function Get-Nom([string]$Chemin) { if ($Chemin) { Split-Path -Leaf $Chemin } else { '' } }

function Get-PortsEcoute {
  if ($env:PERF_PC_PORTS) {
    $h = @{}
    ($env:PERF_PC_PORTS | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $h[[int]$_.Name] = [int]$_.Value }
    return $h
  }
  $h = @{}
  Get-NetTCPConnection -State Listen | ForEach-Object { if (-not $h.ContainsKey([int]$_.LocalPort)) { $h[[int]$_.LocalPort] = [int]$_.OwningProcess } }
  $h
}

function Test-Session($p) { $p.Nom -match '^claude(\.exe)?$' -and $p.Commande -notmatch '--type=' -and $p.Commande -notmatch '\\WindowsApps\\' }

function Get-SessionProprietaire($p) {
  $a = Get-Parent $p
  while ($a) { if (Test-Session $a) { return $a }; $a = Get-Parent $a }
  $null
}

# ---------------------------------------------------------------- serveurs de dev : un par arbre

$Script:Serveurs = $null
function Get-Serveurs {
  if ($Script:Serveurs) { return $Script:Serveurs }
  Use-Photo
  $estDev = { param($p) $p.Commande -match $DevMotif }
  $racines = @{}
  foreach ($p in $Script:Photo.Liste) {
    if ($p.Nom -notmatch '^node(\.exe)?$' -or -not (& $estDev $p)) { continue }
    $r = $p; $a = Get-Parent $r
    # on remonte par node et par le cmd d'npm (« cmd /d /s /c nuxt dev »), jamais par un shell de session (bash,
    # powershell) : sa ligne de commande peut citer « nuxi dev », mais l'arrêter tuerait tout ce qu'il porte
    while ($a -and $a.Nom -match '^(node|cmd)(\.exe)?$' -and (& $estDev $a)) { $r = $a; $a = Get-Parent $a }
    $racines[$r.Pid] = $r
  }
  $Script:Ports = $null
  $Script:Serveurs = @($racines.Values | Sort-Object Pid | ForEach-Object {
      $r = $_
      $membres = @($r) + @(Get-Descendants $r.Pid)
      $port = ''
      foreach ($m in $membres) { if ($m.Commande -match '(?:--port[= ]|\s-p\s+)(\d+)') { $port = $Matches[1]; break } }
      if (-not $port) {
        if ($null -eq $Script:Ports) { $Script:Ports = Get-PortsEcoute }
        $ports = $Script:Ports
        $ids = @($membres | ForEach-Object { $_.Pid })
        $port = [string](@($ports.Keys | Where-Object { $ids -contains $ports[$_] -and ($_ -lt 24678 -or $_ -gt 24690) } | Sort-Object) | Select-Object -First 1)
        if (-not $port) { $port = '?' }
      }
      $depot = Get-Depot (Get-Cwd $r)
      $session = Get-SessionProprietaire $r
      $parDossier = $false
      if (-not $session -and $depot) {
        # serveur détaché de sa session (son shell a fini) : la session dont le dossier est le même worktree
        $session = @($Script:Photo.Liste | Where-Object { (Test-Session $_) -and (Get-Depot (Get-Cwd $_)) -eq $depot }) | Select-Object -First 1
        $parDossier = [bool]$session
      }
      [pscustomobject]@{
        Port = $port; Pid = $r.Pid; Pids = @($membres | ForEach-Object { $_.Pid })
        Mo = [math]::Round(($membres | Measure-Object Mo -Sum).Sum)
        Depot = $depot; Depuis = $r.Debut.ToString('HH:mm'); ParDossier = $parDossier
        SessionPid = if ($session) { $session.Pid } else { 0 }
        Session = if ($session) { Get-Depot (Get-Cwd $session) } else { '' }
      }
    })
  $Script:Serveurs
}

function Format-Serveur($s) {
  $nom = Get-Nom $s.Depot; if (-not $nom) { $nom = 'dossier illisible' }
  $qui = if ($s.SessionPid) { "session pid $($s.SessionPid)" + $(if ($s.ParDossier) { ' (même dossier)' } else { '' }) } else { 'sans session' }
  'port {0,-5} {1,5} Mo  {2}  depuis {3}  racine pid {4} ({5} processus)  {6}' -f $s.Port, $s.Mo, $nom, $s.Depuis, $s.Pid, $s.Pids.Count, $qui
}

# ---------------------------------------------------------------- sessions Claude Code

function Get-Sessions {
  Use-Photo
  $serveurPids = @{}; foreach ($s in Get-Serveurs) { foreach ($i in $s.Pids) { $serveurPids[$i] = $true } }
  @($Script:Photo.Liste | Where-Object { Test-Session $_ } | Sort-Object Pid | ForEach-Object {
      $s = $_
      $desc = @(Get-Descendants $s.Pid { param($p) (Test-Session $p) -or $serveurPids.ContainsKey($p.Pid) })
      $navIds = @{}
      foreach ($n in @($desc | Where-Object { $_.Nom -match '^(chrome|msedge|chromium|headless_shell)\.exe$' })) {
        $navIds[$n.Pid] = $true; foreach ($e in Get-Descendants $n.Pid) { $navIds[$e.Pid] = $true }
      }
      $mcp = @($desc | Where-Object { $_.Nom -match '^node(\.exe)?$' -and -not $navIds.ContainsKey($_.Pid) })
      $nav = @($desc | Where-Object { $navIds.ContainsKey($_.Pid) })
      $autres = @($desc | Where-Object { -not $navIds.ContainsKey($_.Pid) -and $_.Nom -notmatch '^node(\.exe)?$' })
      $serveurs = @(Get-Serveurs | Where-Object { $_.SessionPid -eq $s.Pid })
      [pscustomobject]@{
        Pid = $s.Pid; Dossier = Get-Depot (Get-Cwd $s); Depuis = $s.Debut.ToString('HH:mm'); Mo = [math]::Round($s.Mo)
        Mcp = $mcp.Count; McpMo = [math]::Round(($mcp | Measure-Object Mo -Sum).Sum)
        NavMo = [math]::Round(($nav | Measure-Object Mo -Sum).Sum)
        AutresMo = [math]::Round(($autres | Measure-Object Mo -Sum).Sum)
        Serveurs = $serveurs
        TotalMo = [math]::Round($s.Mo + ($desc | Measure-Object Mo -Sum).Sum + ($serveurs | Measure-Object Mo -Sum).Sum)
      }
    })
}

function Get-AppClaude {
  Use-Photo
  $app = @($Script:Photo.Liste | Where-Object { $_.Nom -match '^claude(\.exe)?$' -and -not (Test-Session $_) })
  [pscustomobject]@{ N = $app.Count; Mo = [math]::Round(($app | Measure-Object Mo -Sum).Sum) }
}

function Show-Sessions {
  $ss = @(Get-Sessions)
  if ($ss.Count -eq 0) { 'aucune session Claude Code' } else {
    '{0} sessions Claude Code · claude {1} Mo · MCP {2} Mo ({3} processus node) · navigateurs {4} Mo' -f $ss.Count,
      ($ss | Measure-Object Mo -Sum).Sum, ($ss | Measure-Object McpMo -Sum).Sum, ($ss | Measure-Object Mcp -Sum).Sum, ($ss | Measure-Object NavMo -Sum).Sum
    $ss | Sort-Object TotalMo -Descending | ForEach-Object {
      $srv = if ($_.Serveurs.Count) { ' · serveur ' + (($_.Serveurs | ForEach-Object { "$($_.Port) ($($_.Mo) Mo)" }) -join ', ') } else { '' }
      $nom = Get-Nom $_.Dossier; if (-not $nom) { $nom = 'dossier illisible' }
      '  pid {0,-6} {1,-40} depuis {2}  claude {3} Mo · {4} MCP {5} Mo · navigateurs {6} Mo{7} · total {8} Mo' -f $_.Pid, $nom, $_.Depuis, $_.Mo, $_.Mcp, $_.McpMo, $_.NavMo, $srv, $_.TotalMo
    }
  }
  $app = Get-AppClaude
  "application Claude (fenêtre, onglets, services) : $($app.N) processus, $($app.Mo) Mo"
  ''
  'Pour alléger sans rien casser, dans cet ordre :'
  '  1. archiver les sessions terminées (le réglage auto_archive_on_pr_close de l''app le fait à la fermeture de la PR) ;'
  '  2. dans une session de travail, ne garder que les connecteurs MCP utiles : chaque connecteur coûte un processus node par session ;'
  '  3. fermer les navigateurs de recette inactifs (perf-pc navigateurs, perf-pc orphelins).'
  'perf-pc ne change aucun réglage : la décision reste à la personne.'
}

# ---------------------------------------------------------------- navigateurs

function Get-Navigateurs {
  Use-Photo
  $Script:Photo.Liste | Where-Object { $_.Nom -match '^(chrome|msedge|chromium|headless_shell)\.exe$' -and $_.Commande -notmatch '--type=' } |
    ForEach-Object {
      $main = $_
      $famille = @($main) + @(Get-Descendants $main.Pid)
      [pscustomobject]@{
        Pid     = $main.Pid
        Parent  = $main.Parent
        Etat    = if (Get-Parent $main) { 'vivant' } else { 'ORPHELIN' }
        Mo      = [math]::Round(($famille | Measure-Object Mo -Sum).Sum)
        Depuis  = $main.Debut.ToString('HH:mm')
        Pilote  = if ($main.Commande -match 'ms-playwright|playwright_chromiumdev_profile|playwright-mcp') { 'playwright' }
                  elseif ($main.Commande -match 'puppeteer|--remote-debugging-pipe|--enable-automation') { 'automate' } else { 'utilisateur' }
        AgeMin  = [math]::Floor(((Get-Date) - $main.Debut).TotalMinutes)
      }
    }
}

# ---------------------------------------------------------------- créneaux lourds

function Get-Qui {
  if ($env:PERF_PC_QUI) { return $env:PERF_PC_QUI }
  Get-Depot (Get-Location).ProviderPath
}

# Le pid de la session Claude Code qui appelle : la réservation meurt avec elle, même si personne ne la libère.
function Get-SessionAppelante {
  if ($Simulation) { return 0 }
  Use-Photo
  $p = $Script:Photo.ParId[$PID]
  while ($p) { if (Test-Session $p) { return $p.Pid }; $p = Get-Parent $p }
  0
}

function Get-Creneaux {
  if (-not (Test-Path -LiteralPath $DossierCreneaux)) { return @() }
  $maintenant = [DateTimeOffset]::Now
  @(Get-ChildItem -LiteralPath $DossierCreneaux -Filter '*.json' | ForEach-Object {
      $f = $_
      $c = $null
      try { $c = Get-Content -Raw -Encoding UTF8 -LiteralPath $f.FullName | ConvertFrom-Json } catch { }
      $expire = $null
      if ($c) { try { $expire = [DateTimeOffset]::Parse([string]$c.expire) } catch { } }
      if (-not $c -or -not $expire) { return }  # illisible (peut-être en cours d'écriture) : ignoré, jamais supprimé
      $mort = $false
      if ([int]$c.pid -gt 0 -and -not $Simulation) {
        $p = Get-Process -Id ([int]$c.pid) -ErrorAction SilentlyContinue
        $mort = (-not $p) -or ($c.pid_debut -and $p.StartTime.ToString('o') -ne [string]$c.pid_debut)  # pid réutilisé
      }
      if ($expire -le $maintenant -or $mort) {
        Remove-Item -LiteralPath $f.FullName -Force
      } else {
        $c | Add-Member -NotePropertyName Fichier -NotePropertyValue $f.FullName -PassThru |
          Add-Member -NotePropertyName Fin -NotePropertyValue $expire -PassThru
      }
    })
}

function Format-Creneau($c) { '{0} : {1} ({2} Mo) par {3} jusqu''à {4:HH:mm}' -f $c.id, $c.quoi, $c.mo, (Get-Nom $c.qui), $c.Fin.LocalDateTime }

function Invoke-AvecVerrou([scriptblock]$Bloc) {
  # Mutex nommé : deux `reserver` simultanés ne décident pas sur la même lecture ; libéré par le système si le
  # processus meurt, donc jamais de verrou fantôme.
  $m = New-Object System.Threading.Mutex($false, 'Local\kwa-perf-pc-creneaux')
  $pris = $false
  try {
    try { $pris = $m.WaitOne(10000) } catch [System.Threading.AbandonedMutexException] { $pris = $true }
    if (-not $pris) { 'verrou des créneaux occupé depuis 10 s : réessayer'; return 5 }
    & $Bloc
  } finally { if ($pris) { $m.ReleaseMutex() }; $m.Dispose() }
}

# Une réservation appartient à une session (son pid) ; hors session, au dossier. Deux sessions d'un même worktree
# ne se confondent donc pas.
function Get-Cle($Qui, [int]$SessionPid) { if ($SessionPid -gt 0) { "pid:$SessionPid" } else { "qui:$(([string]$Qui).ToLowerInvariant())" } }

function Invoke-Reserver {
  if (-not $Profils.Contains($Profil)) {
    "profil inconnu : « $Profil ». Profils : " + (($Profils.Keys | ForEach-Object { "$_ ($($Profils[$_].mo) Mo, $($Profils[$_].minutes) min)" }) -join ', ')
    return 2
  }
  $pr = $Profils[$Profil]
  $duree = if ($Minutes -gt 0) { [math]::Min($Minutes, $DureeMaxMinutes) } else { $pr.minutes }
  $qui = Get-Qui
  $sessionPid = Get-SessionAppelante
  Invoke-AvecVerrou {
    $moi = Get-Cle $qui $sessionPid
    $tous = @(Get-Creneaux)
    $autres = @($tous | Where-Object { (Get-Cle $_.qui ([int]$_.pid)) -ne $moi })
    $renouvellement = @($tous | Where-Object { (Get-Cle $_.qui ([int]$_.pid)) -eq $moi }).Count -gt 0
    if ($autres.Count) {
      'refusé : un travail lourd est déjà réservé — ' + (($autres | ForEach-Object { Format-Creneau $_ }) -join ' ; ')
      'attendre sa fin (perf-pc creneaux) ou différer ; ne jamais supprimer la réservation d''une autre session.'
      return 3
    }
    $m = Get-Memoire
    # un renouvellement ne recompte pas la marge : son propre travail est déjà dans la RAM consommée
    if (-not $renouvellement -and $m.LibreMo -lt $pr.mo + $MargeMo) {
      "refusé : RAM libre $($m.LibreMo) Mo, il faut $($pr.mo) Mo pour « $Profil » plus $MargeMo Mo de marge."
      'libérer d''abord (perf-pc etat : session terminée à archiver, navigateur inactif, serveur qui ne sert plus) ou différer.'
      return 3
    }
    $id = ((Get-Nom $qui) -replace '[^A-Za-z0-9._-]', '_'); if (-not $id) { $id = 'inconnu' }
    if ($sessionPid -gt 0) { $id += "-$sessionPid" }
    $pidDebut = if ($sessionPid -gt 0) { (Get-Process -Id $sessionPid).StartTime.ToString('o') } else { '' }
    $debut = [DateTimeOffset]::Now
    $c = [ordered]@{ id = $id; qui = $qui; profil = $Profil; quoi = if ($Quoi) { $Quoi } else { $pr.quoi }; mo = $pr.mo
      pid = $sessionPid; pid_debut = $pidDebut; debut = $debut.ToString('o'); expire = $debut.AddMinutes($duree).ToString('o') }
    $fichier = Join-Path $DossierCreneaux "$id.json"
    try {
      New-Item -ItemType Directory -Force $DossierCreneaux -ErrorAction Stop | Out-Null
      [IO.File]::WriteAllText("$fichier.tmp", ($c | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))
      Move-Item -Force "$fichier.tmp" $fichier -ErrorAction Stop
    } catch {
      "ÉCHEC : réservation non écrite ($($_.Exception.Message)) ; ne pas lancer le travail lourd comme s'il était réservé."
      return 6
    }
    "réservé : $($c.quoi) ($($c.mo) Mo) pour $id jusqu'à $($debut.AddMinutes($duree).LocalDateTime.ToString('HH:mm')) ; libérer à la fin : perf-pc liberer"
    return 0
  }
}

function Invoke-Liberer {
  $qui = Get-Qui
  $moi = Get-Cle $qui (Get-SessionAppelante)
  $tous = @(Get-Creneaux)
  $miennes = @($tous | Where-Object { (Get-Cle $_.qui ([int]$_.pid)) -eq $moi })
  if ($Id -and -not @($miennes | Where-Object { $_.id -eq $Id }).Count -and @($tous | Where-Object { $_.id -eq $Id }).Count) {
    "refusé : la réservation $Id appartient à une autre session ; elle expire seule ou meurt avec sa session."
    return 3
  }
  $cibles = @($miennes | Where-Object { -not $Id -or $_.id -eq $Id })
  if ($cibles.Count -eq 0) { "aucune réservation à libérer pour $(if ($Id) { $Id } else { Get-Nom $qui })"; return 0 }
  $cibles | ForEach-Object { Remove-Item -LiteralPath $_.Fichier -Force; "libéré : $(Format-Creneau $_)" }
  0
}

# ---------------------------------------------------------------- charge.json

function Get-Niveau([int]$LibreMo, [double]$EngagementPct) {
  if ($LibreMo -lt $SeuilSature.ram_libre_mo -or $EngagementPct -ge $SeuilSature.engagement_pct) { return 'sature' }
  if ($LibreMo -lt $SeuilTendu.ram_libre_mo -or $EngagementPct -ge $SeuilTendu.engagement_pct) { return 'tendu' }
  'ok'
}

function Get-WslMo {
  if ($Simulation) { return 0 }
  [math]::Round((Get-Process -Name vmmemWSL, vmmem -ErrorAction SilentlyContinue | Measure-Object WorkingSet64 -Sum).Sum / 1MB)
}

function Write-Charge {
  $m = Get-Memoire
  $pct = if ($m.LimiteGo -gt 0) { [math]::Round(100 * $m.CommitGo / $m.LimiteGo) } else { 0 }
  $srv = @(Get-Serveurs)
  $serveurs = @($srv | ForEach-Object { [ordered]@{ port = $_.Port; pid = $_.Pid; pids = $_.Pids; mo = $_.Mo; depot = $_.Depot
        depuis = $_.Depuis; session = $_.Session; session_pid = $_.SessionPid } })
  $doublons = @($srv | Where-Object { $_.Depot } | Group-Object Depot | Where-Object { $_.Count -gt 1 } | ForEach-Object {
      [ordered]@{ depot = $_.Name; ports = @($_.Group | ForEach-Object { $_.Port }) } })
  $sessions = @(Get-Sessions | ForEach-Object { [ordered]@{ pid = $_.Pid; dossier = $_.Dossier; mo = $_.Mo; mcp = $_.Mcp
        mcp_mo = $_.McpMo; navigateurs_mo = $_.NavMo; total_mo = $_.TotalMo; depuis = $_.Depuis } })
  $navigateurs = @(Get-Navigateurs | Where-Object { $_.Pilote -eq 'playwright' } | ForEach-Object { [ordered]@{ pid = $_.Pid; etat = $_.Etat; mo = $_.Mo; depuis = $_.Depuis } })
  $creneaux = @(Get-Creneaux | ForEach-Object { [ordered]@{ id = $_.id; qui = $_.qui; quoi = $_.quoi; mo = $_.mo; expire = $_.expire } })
  $app = Get-AppClaude
  $charge = [ordered]@{
    horodatage     = (Get-Date).ToString('o')
    niveau         = Get-Niveau $m.LibreMo $pct
    ram            = [ordered]@{ libre_mo = $m.LibreMo; total_mo = $m.TotalMo; engage_go = $m.CommitGo; limite_go = $m.LimiteGo; engagement_pct = $pct }
    cpu_pct        = $m.Cpu
    claude         = [ordered]@{ processus = @($Script:Photo.Liste | Where-Object { $_.Nom -match '^claude(\.exe)?$' }).Count
      sessions = $sessions.Count; application_mo = $app.Mo }
    sessions       = $sessions
    serveurs       = $serveurs
    serveurs_en_double = $doublons
    navigateurs    = $navigateurs
    creneaux       = $creneaux
    wsl_mo         = Get-WslMo
    seuils         = [ordered]@{ tendu = $SeuilTendu; sature = $SeuilSature; regle = 'sature si RAM libre < sature.ram_libre_mo ou engagement >= sature.engagement_pct ; tendu de même avec les seuils tendu ; ok sinon' }
  }
  New-Item -ItemType Directory -Force $Kwa | Out-Null
  $tmp = "$ChargeJson.$PID.tmp"
  [IO.File]::WriteAllText($tmp, ($charge | ConvertTo-Json -Depth 6), (New-Object Text.UTF8Encoding $false))
  Move-Item -Force $tmp $ChargeJson
  $charge
}

# ---------------------------------------------------------------- arrêt vérifié

function Test-PortEcoute([int]$P) {
  if (Get-NetTCPConnection -State Listen -LocalPort $P -ErrorAction SilentlyContinue) { return $true }
  foreach ($h in '127.0.0.1', '::1') {
    $c = New-Object Net.Sockets.TcpClient
    try { if ($c.ConnectAsync($h, $P).Wait(300) -and $c.Connected) { return $true } } catch { } finally { $c.Dispose() }
  }
  $false
}

function Invoke-Stop {
  if ($Port -le 0) { 'préciser -Port <numéro>'; return 2 }
  $cibles = @(Get-Serveurs | Where-Object { $_.Port -eq "$Port" })
  if ($cibles.Count -eq 0) {
    $tenu = if (-not $Simulation) { (Get-PortsEcoute)[$Port] } else { $null }
    if ($tenu) { "aucun serveur de dev sur le port $Port ; il est tenu par le pid $tenu ($((Get-Process -Id $tenu).ProcessName)), que perf-pc n'arrête pas" }
    else { "aucun serveur de dev sur le port $Port" }
    return 1
  }
  $pids = @($cibles | ForEach-Object { $_.Pids }) | Select-Object -Unique
  $moi = @(); $p = $Script:Photo.ParId[$PID]; while ($p) { $moi += $p.Pid; $p = Get-Parent $p }
  $siens = @($pids | Where-Object { $moi -contains $_ })
  if ($siens.Count) { "refusé : l'arbre du port $Port contient un ancêtre de perf-pc (pids $($siens -join ', ')) ; l'arrêter tuerait l'appelant"; return 4 }
  if ($Simulation) { "simulation : arrêterait le port $Port, pids $($pids -join ', ')"; return 0 }
  foreach ($c in $cibles) { & taskkill.exe /T /F /PID $c.Pid 2>&1 | Out-Null }
  $limite = (Get-Date).AddSeconds(15)
  do {
    $vivants = @($pids | Where-Object { Get-Process -Id $_ -ErrorAction SilentlyContinue })
    $ecoute = Test-PortEcoute $Port
    if (-not $vivants.Count -and -not $ecoute) { break }
    Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $limite)
  $mo = ($cibles | Measure-Object Mo -Sum).Sum
  if ($vivants.Count -or $ecoute) {
    "ÉCHEC : port $Port " + $(if ($ecoute) { 'toujours en écoute' } else { 'libre' }) + $(if ($vivants.Count) { ", pids encore vivants : $($vivants -join ', ')" } else { '' })
    'vérifier avec perf-pc serveurs ; ne pas annoncer le serveur arrêté.'
    return 4
  }
  "arrêté et vérifié : port $Port libre, $($pids.Count) processus terminés, $mo Mo rendus ($((($cibles | ForEach-Object { Get-Nom $_.Depot }) -join ', ')))"
  0
}

# ---------------------------------------------------------------- docker et WSL

function Show-Docker {
  $lignes = @(docker ps --format '{{.Names}}|{{.Status}}|{{.Ports}}' 2>$null)
  $wsl = Get-WslMo
  if ($lignes.Count -eq 0) {
    'aucun conteneur en cours (ou Docker arrêté)'
    "VM WSL (vmmemWSL) : $wsl Mo"
    if ($wsl -gt 0) { "aucun conteneur : « wsl --shutdown » rendrait environ $wsl Mo. À lancer par toi ; un agent ne le lance jamais." }
    return
  }
  Use-Photo
  $utilises = 0
  foreach ($l in $lignes) {
    $nom, $statut, $ports = $l -split '\|', 3
    $hotes = @([regex]::Matches([string]$ports, ':(\d+)->') | ForEach-Object { [int]$_.Groups[1].Value } | Select-Object -Unique)
    $clients = @($hotes | ForEach-Object { Get-NetTCPConnection -State Established -RemotePort $_ -ErrorAction SilentlyContinue } |
        Where-Object { $_.OwningProcess -gt 4 } | ForEach-Object { $_.OwningProcess } | Select-Object -Unique)
    $qui = @($clients | ForEach-Object {
        $p = $Script:Photo.ParId[[int]$_]
        if ($p) { $s = if (Test-Session $p) { $p } else { Get-SessionProprietaire $p }; if ($s) { Get-Nom (Get-Depot (Get-Cwd $s)) } else { "pid $($p.Pid) $($p.Nom)" } }
      } | Select-Object -Unique)
    if ($qui.Count) { $utilises++ }
    '{0}  {1}  ports {2}  {3}' -f $nom, $statut, ($hotes -join ','), $(if ($qui.Count) { 'utilisé par ' + ($qui -join ', ') } else { 'aucune connexion active' })
  }
  "VM WSL (vmmemWSL) : $wsl Mo (les conteneurs eux-mêmes sont légers ; c'est la VM qui pèse)"
  if ($utilises -eq 0) {
    "aucun conteneur n'est utilisé en ce moment : « docker stop » puis « wsl --shutdown » rendraient environ $wsl Mo. À décider par toi ; un agent ne le lance jamais."
  } else {
    'des sessions utilisent les conteneurs : ne pas arrêter WSL.'
  }
}

# ---------------------------------------------------------------- worktrees

function Get-Taille([string]$Dossier) {
  $total = [long]0; $pile = New-Object System.Collections.Stack; $pile.Push((New-Object IO.DirectoryInfo $Dossier))
  while ($pile.Count) {
    $d = $pile.Pop()
    try {
      foreach ($f in $d.EnumerateFiles()) { $total += $f.Length }
      foreach ($s in $d.EnumerateDirectories()) { if (-not ($s.Attributes -band [IO.FileAttributes]::ReparsePoint)) { $pile.Push($s) } }
    } catch { }
  }
  $total
}

function Show-Worktrees {
  $base = if ($Racine) { $Racine } else { Join-Path $HOME 'programmeInformatique' }
  $projets = @(Get-Item -LiteralPath $base) + @(Get-ChildItem -LiteralPath $base -Directory -Force)
  $wts = @($projets | ForEach-Object { Join-Path $_.FullName '.claude\worktrees' } | Where-Object { Test-Path -LiteralPath $_ } |
      ForEach-Object { Get-ChildItem -LiteralPath $_ -Directory -Force })
  if ($wts.Count -eq 0) { "aucun worktree sous $base"; return }
  Use-Photo
  $cwds = @($Script:Photo.Liste | Where-Object { $_.Nom -match '^(claude|node|bash|powershell|pwsh|cmd)(\.exe)?$' } |
      ForEach-Object { Get-Cwd $_ } | Where-Object { $_ } | Select-Object -Unique)
  $total = 0
  $lignes = @($wts | ForEach-Object {
      $w = $_.FullName
      $mo = [math]::Round((Get-Taille $w) / 1MB); $total += $mo
      $ts = (& git -C $w log -1 --format=%ct 2>$null)
      $derniere = if ($ts) { [DateTimeOffset]::FromUnixTimeSeconds([long]$ts).LocalDateTime } else { $_.LastWriteTime }
      $jours = [math]::Floor(((Get-Date) - $derniere).TotalDays)
      $estGit = Test-Path -LiteralPath (Join-Path $w '.git')
      $modifs = if ($estGit) { @(& git -C $w status --porcelain 2>$null).Count } else { 0 }
      $usage = @($cwds | Where-Object { $_ -eq $w -or $_.StartsWith("$w\", [StringComparison]::OrdinalIgnoreCase) }).Count
      $avis = if ($usage) { 'utilisé par une session ou un processus : garder' }
      elseif (-not $estGit) { 'pas un worktree git : à regarder à la main' }
      elseif ($modifs) { "$modifs modification(s) non commitée(s) : à regarder avant tout nettoyage" }
      elseif ($jours -ge 3) { "nettoyable : git worktree remove `"$w`" (ou archiver la session dans l'app)" }
      else { 'récent : garder' }
      [pscustomobject]@{ Mo = $mo; Texte = '{0,6} Mo  {1,-45} {2,3} j  {3}' -f $mo, ("$(Split-Path -Leaf (Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $w))))/$($_.Name)"), $jours, $avis }
    })
  $lignes | Sort-Object Mo -Descending | ForEach-Object { $_.Texte }
  "total : $total Mo dans $($wts.Count) worktree(s). perf-pc ne supprime rien : la commande proposée est à lancer par toi."
}

# ---------------------------------------------------------------- état et veille

function Show-Etat {
  $m = Get-Memoire
  "RAM libre : $($m.LibreMo) Mo sur $($m.TotalMo) · CPU : $($m.Cpu) % · engagement : $($m.CommitGo) / $($m.LimiteGo) Go"
  ''
  'Processus les plus lourds :'
  Use-Photo
  $Script:Photo.Liste | Group-Object Nom | ForEach-Object {
    [pscustomobject]@{ Nom = $_.Name; N = $_.Count; Mo = [math]::Round(($_.Group | Measure-Object Mo -Sum).Sum) }
  } | Sort-Object Mo -Descending | Select-Object -First 8 | ForEach-Object { '  {0,-22} {1,3} proc  {2,6} Mo' -f $_.Nom, $_.N, $_.Mo }
  ''
  'Sessions Claude Code :'
  $ss = @(Get-Sessions)
  if ($ss.Count -eq 0) { '  aucune' } else {
    $ss | Sort-Object TotalMo -Descending | ForEach-Object {
      $nom = Get-Nom $_.Dossier; if (-not $nom) { $nom = 'dossier illisible' }
      '  pid {0,-6} {1,-40} {2,5} Mo en tout ({3} MCP)' -f $_.Pid, $nom, $_.TotalMo, $_.Mcp }
  }
  ''
  'Serveurs de dev :'
  $s = @(Get-Serveurs)
  if ($s.Count -eq 0) { '  aucun' } else { $s | ForEach-Object { '  ' + (Format-Serveur $_) } }
  ''
  'Navigateurs pilotés :'
  $n = @(Get-Navigateurs | Where-Object { $_.Pilote -eq 'playwright' })
  if ($n.Count -eq 0) { '  aucun' } else { $n | ForEach-Object { '  pid {0,-6} {1,-8} {2,5} Mo  depuis {3}' -f $_.Pid, $_.Etat, $_.Mo, $_.Depuis } }
  ''
  'Créneaux lourds réservés :'
  $c = @(Get-Creneaux)
  if ($c.Count -eq 0) { '  aucun' } else { $c | ForEach-Object { '  ' + (Format-Creneau $_) } }
  ''
  'Conteneurs Docker :'
  $d = @(docker ps --format '{{.Names}}  ({{.Status}})' 2>$null)
  if ($d.Count -gt 0) { $d | ForEach-Object { "  $_" } } else { '  aucun ou Docker arrêté' }
  "  VM WSL : $(Get-WslMo) Mo"
}

function Get-ReleveVeille {
  if ($env:PERF_PC_RELEVES) {
    if ($null -eq $Script:Releves) { $Script:Releves = New-Object System.Collections.Queue; Get-Content -Encoding UTF8 $env:PERF_PC_RELEVES | Where-Object { $_.Trim() } | ForEach-Object { $Script:Releves.Enqueue($_) } }
    if ($Script:Releves.Count -eq 0) { return $null }
    $v = $Script:Releves.Dequeue() -split '\s+'
    return [pscustomobject]@{ LibreMo = [int]$v[0]; Cpu = [int]$v[1] }
  }
  Get-Memoire
}

function Invoke-Veille {
  $debut = Get-Date; $bas = 0; $haut = 0; $chaud = 0; $froid = 0; $ramBasse = $false; $cpuHaut = $false
  Dire "veille : une ligne quand la RAM libre passe sous $RamMo Mo (2 relevés) ou remonte, ou quand le CPU dépasse $Cpu % (4 relevés) ou redescend ; relevé toutes les $Secondes s"
  while ($true) {
    $m = Get-ReleveVeille
    if (-not $m) { Dire 'fin de veille : relevés épuisés'; break }
    if ($m.LibreMo -lt $RamMo) { $bas++; $haut = 0 } else { $haut++; $bas = 0 }
    if ($m.Cpu -gt $Cpu) { $chaud++; $froid = 0 } else { $froid++; $chaud = 0 }
    if (-not $ramBasse -and $bas -ge 2) { $ramBasse = $true; Dire ('{0:HH:mm:ss} RAM basse : {1} Mo libres (seuil {2}), CPU {3} %' -f (Get-Date), $m.LibreMo, $RamMo, $m.Cpu) }
    if ($ramBasse -and $haut -ge 2) { $ramBasse = $false; Dire ('{0:HH:mm:ss} RAM rétablie : {1} Mo libres (seuil {2})' -f (Get-Date), $m.LibreMo, $RamMo) }
    if (-not $cpuHaut -and $chaud -ge 4) { $cpuHaut = $true; Dire ('{0:HH:mm:ss} CPU haut : {1} % depuis {2} s, RAM libre {3} Mo' -f (Get-Date), $m.Cpu, (4 * $Secondes), $m.LibreMo) }
    if ($cpuHaut -and $froid -ge 4) { $cpuHaut = $false; Dire ('{0:HH:mm:ss} CPU redescendu : {1} %' -f (Get-Date), $m.Cpu) }
    if ($Duree -gt 0 -and ((Get-Date) - $debut).TotalSeconds -ge $Duree) { Dire 'fin de veille'; break }
    if ($Secondes -gt 0) { Start-Sleep -Seconds $Secondes }
  }
}

$code = 0
switch ($Commande) {
  'aide' { Get-Help $MyInvocation.MyCommand.Path -Detailed | Out-String }
  'etat' { Show-Etat; Write-Charge | Out-Null; "charge : $ChargeJson" }
  'sentinelle' {
    while ($true) {
      $Script:Photo = $null; $Script:Serveurs = $null
      $c = Write-Charge
      Dire ("{0:HH:mm:ss} niveau {1} · RAM libre {2} Mo · engagement {3} % · sessions {4} · serveurs {5} · navigateurs {6} · créneaux {7} → {8}" -f (Get-Date), $c.niveau, $c.ram.libre_mo, $c.ram.engagement_pct, $c.claude.sessions, $c.serveurs.Count, $c.navigateurs.Count, $c.creneaux.Count, $ChargeJson)
      if (-not $Boucle) { break }
      Start-Sleep -Seconds ([math]::Max($Secondes, 10))
    }
  }
  'serveurs' {
    $s = @(Get-Serveurs)
    if ($s.Count -eq 0) { 'aucun serveur de dev' } else { $s | ForEach-Object { Format-Serveur $_ } }
  }
  'stop' { $r = @(Invoke-Stop); $code = [int]$r[-1]; if ($r.Count -gt 1) { $r[0..($r.Count - 2)] } }
  'sessions' { Show-Sessions }
  'navigateurs' {
    $n = @(Get-Navigateurs)
    if ($n.Count -eq 0) { 'aucun navigateur' } else { $n | ForEach-Object { 'pid {0,-6} parent {1,-6} {2,-8} {3,-11} {4,5} Mo  depuis {5}' -f $_.Pid, $_.Parent, $_.Etat, $_.Pilote, $_.Mo, $_.Depuis } }
  }
  'orphelins' {
    # parent mort ne prouve pas l'abandon : on n'arrête qu'un navigateur reconnu comme Playwright (jamais Puppeteer ni
    # celui de l'utilisateur) et orphelin depuis au moins 10 minutes
    $o = @(Get-Navigateurs | Where-Object { $_.Etat -eq 'ORPHELIN' -and $_.Pilote -eq 'playwright' -and $_.AgeMin -ge 10 })
    if ($o.Count -eq 0) { 'aucun navigateur Playwright orphelin depuis plus de 10 minutes' }
    elseif ($Simulation) { $o | ForEach-Object { "simulation : arrêterait le navigateur orphelin pid $($_.Pid)" } }
    else { $o | ForEach-Object { & taskkill.exe /T /F /PID $_.Pid 2>&1 | Out-Null; "arrêté : navigateur orphelin pid $($_.Pid), $($_.Mo) Mo" } }
  }
  'docker' { Show-Docker }
  'worktrees' { Show-Worktrees }
  'reserver' { $r = @(Invoke-Reserver); $code = [int]$r[-1]; if ($r.Count -gt 1) { $r[0..($r.Count - 2)] } }
  'liberer' { $r = @(Invoke-Liberer); $code = [int]$r[-1]; if ($r.Count -gt 1) { $r[0..($r.Count - 2)] } }
  'creneaux' { $c = @(Get-Creneaux); if ($c.Count -eq 0) { 'aucun créneau lourd réservé' } else { $c | ForEach-Object { Format-Creneau $_ } } }
  'veille' { Invoke-Veille }
}
exit $code

export type Role = 'pari' | 'plancher' | 'autre'
export type StatutProjet = 'actif' | 'preparation' | 'maintenance' | 'ecouler' | 'plafonne' | 'attente'
// heures : temps par semaine ; partTokens : part budgétée de la consommation Claude de la semaine (en %) ;
// dossiers : les dossiers sous programmeInformatique dont les sessions comptent pour ce projet ("" = la racine)
export type Projet = { id: string; nom: string; role: Role; statut: StatutProjet; heures: number; partTokens: number; dossiers: string[] }
export type Echeance = { date: string; titre: string; qui: string; fait?: boolean }
export type EtatGo = 'oui' | 'non' | 'inconnu'
export type ConditionGo = { titre: string; etat: EtatGo }
export type Etat = {
  version: number
  majLe: string
  pari: { projet: string; porte: string }
  plancher: { projet: string; note: string }
  heuresSemaine: number
  projets: Projet[]
  echeances: Echeance[]
  conditionsGo: ConditionGo[]
}
// La consommation d'une semaine, par dossier de session, en équivalent dollars (sert seulement à calculer des parts)
export type Conso = Record<string, number>
// Le coût de la session déjà compté. depuis : le startedAt de la session (il change après un /clear) ;
// usd null : session reprise, la base sera prise à la première fin de tour
export type Releve = { depuis: number; usd: number | null }
export type Section = 'go' | 'echeances' | 'projets'
export type Vue = { etat: Etat | null; erreurEtat: string | null }

declare module 'claude-code' {
  interface PluginState {
    // lu : l'heure de la dernière relecture ; plies : section → repliée ; conso : la semaine en cours, relue du store ;
    // vu : le coût de la session déjà compté, pour n'ajouter au store que la différence à chaque fin de tour
    'planification': {
      vue: Vue | null; isHidden: boolean; lu: number; plies: Record<string, boolean>
      conso: { semaine: string; parDossier: Conso }; vu: Releve | null
    }
  }
}

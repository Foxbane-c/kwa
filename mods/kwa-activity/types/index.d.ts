export type Brick = 'cadrer' | 'faire' | 'prouver' | 'relire' | 'livrer' | 'capitaliser'
export type Step = {
  id: string
  kind: 'skill' | 'agent' | 'garde'
  name: string
  task: string
  brick: Brick
  startedAt: number
  endedAt: number | null
  isAborted: boolean
  // lancé par un script de workflow : $.agent.list() ne le liste pas, seule sa fin de tour le clôt
  viaWorkflow?: boolean
}
// La dernière action vue par le mod : ce qu'un outil vient de faire, la brique qu'il touche, et par qui
export type Live = { label: string; brick: Brick | null; at: number; byAgent: boolean }
export type Usage = { usd: number | null; tokens: number | null; window: number; percent: number | null }

// La boîte aux notes : ce que les sous-agents rendent et ce qui s'écrit dans un vault, déposé dans SuiviAgents
export type Niveau = 'decision' | 'rien' | 'info'
export type NoteKind = 'rapport' | 'note-ecrite'
export type Note = {
  id: string
  kind: NoteKind
  // l'agent qui l'a rendue ou écrite ; null pour le fil principal
  agentId: string | null
  niveau: Niveau
  ligne: string
  titre: string
  isRead: boolean
  // false tant que SuiviAgents n'a pas confirmé le dépôt, ou si le dépôt a échoué (error le dit)
  isDeposited: boolean
  error?: string
}
// La charge de la machine d'après ~/.kwa/charge.json (sentinelle perf-pc) : niveau, ligne à montrer, instant de la mesure
export type ChargeLevel = 'ok' | 'tendu' | 'sature'
export type ChargeLine = { niveau: ChargeLevel; ligne: string; at: number }
// La lecture à voix haute en cours ou ratée : une seule à la fois
export type Voice = { noteId: string; state: 'reading' | 'unconfigured' | 'unavailable' | 'failed'; message?: string }

declare module 'claude-code' {
  interface PluginState {
    // first : la première skill Kwa de la session, qui dit le workflow ; elle survit à la troncature de steps
    'kwa-activity': { steps: Step[]; first: string | null; usage: Usage | null; frame: number; beat: number; isHidden: boolean
      // live : la dernière action ; touched : les briques où les outils du fil principal ont travaillé
      live: Live | null; touched: Brick[]
      // charge : la ligne de charge de la machine (sentinelle perf-pc), null quand tout va bien
      charge: ChargeLine | null
      // notes : la boîte aux notes ; isBoxOpen : la boîte des sous-agents dépliée ; voice : la lecture en cours ou ratée
      notes: Note[]; isBoxOpen: boolean; voice: Voice | null }
  }
}

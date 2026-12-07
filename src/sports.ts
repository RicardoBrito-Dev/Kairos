// Futebol pela API pública do site da ESPN (sem chave): próximos jogos e últimos resultados de
// qualquer time, em todas as competições, e os jogos de hoje de um campeonato.
// Time padrão no .env: KAIROS_TIME=Flamengo (entra também no briefing da manhã).

const UA = { 'User-Agent': 'Kairos/0.15 (assistente pessoal)' }

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(12_000) })
  if (!res.ok) throw new Error(`a ESPN respondeu ${res.status}`)
  return res.json()
}

const memo = new Map<string, { at: number; value: unknown }>()
async function cached<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const hit = memo.get(key)
  if (hit && Date.now() - hit.at < ttl) return hit.value as T
  const value = await load()
  memo.set(key, { at: Date.now(), value })
  return value
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

const LEAGUE_NAMES: [RegExp, string][] = [
  [/Brazilian Serie A/i, 'Brasileirão'],
  [/Brazilian Serie B/i, 'Série B'],
  [/Libertadores/i, 'Libertadores'],
  [/Sudamericana/i, 'Sul-Americana'],
  [/Copa do Bra[sz]il/i, 'Copa do Brasil'],
  [/Carioca/i, 'Carioca'],
  [/Paulista/i, 'Paulistão'],
  [/Mineiro/i, 'Mineiro'],
  [/Gaucho|Gaúcho/i, 'Gauchão'],
  [/Club World Cup/i, 'Mundial de Clubes'],
  [/Champions League/i, 'Champions League'],
  [/LaLiga|Spanish/i, 'LaLiga'],
  [/Premier League|English/i, 'Premier League'],
  [/Serie A|Italian/i, 'Série A italiana'],
  [/Bundesliga|German/i, 'Bundesliga'],
  [/Friendly/i, 'Amistoso']
]
const leagueName = (name: string) => LEAGUE_NAMES.find(([re]) => re.test(name))?.[1] ?? name

/** Campeonatos para "jogos de hoje" (código da ESPN). */
export const LEAGUES: Record<string, string> = {
  brasileirao: 'bra.1',
  'serie b': 'bra.2',
  'copa do brasil': 'bra.copa_do_brazil',
  libertadores: 'conmebol.libertadores',
  'sul-americana': 'conmebol.sudamericana',
  carioca: 'bra.camp.carioca',
  paulista: 'bra.camp.paulista',
  champions: 'uefa.champions',
  premier: 'eng.1',
  laliga: 'esp.1',
  'serie a italiana': 'ita.1',
  bundesliga: 'ger.1',
  mundial: 'fifa.cwc'
}

export interface Match {
  at: number
  league: string
  home: string
  away: string
  homeScore?: string
  awayScore?: string
  venue: string
  /** "Encerrado", "45'", "Intervalo", "Agendado"… */
  status: string
  state: 'pre' | 'in' | 'post'
}

/** O time principal (sem base nem feminino) mais parecido com o nome. */
async function findTeam(name: string): Promise<{ id: string; name: string } | null> {
  return cached(`team:${norm(name)}`, 7 * 86_400_000, async () => {
    const j = await getJson(`https://site.web.api.espn.com/apis/search/v2?query=${encodeURIComponent(name)}&limit=10&type=team`)
    const teams: any[] = (j.results ?? []).flatMap((r: any) => r.contents ?? []).filter((c: any) => c.sport === 'soccer')
    const main = teams.find((c) => !/\bU-?\d{2}\b|women|feminin/i.test(`${c.displayName} ${c.defaultLeagueSlug ?? ''}`) && !/\.w\./.test(c.defaultLeagueSlug ?? ''))
    const pick = main ?? teams[0]
    const id = String(pick?.uid ?? '').match(/t:(\d+)/)?.[1]
    return id ? { id, name: String(pick.displayName) } : null
  })
}

const STATUS_PT: Record<string, string> = { STATUS_FULL_TIME: 'Encerrado', STATUS_FINAL: 'Encerrado', STATUS_HALFTIME: 'Intervalo', STATUS_SCHEDULED: 'Agendado', STATUS_POSTPONED: 'Adiado', STATUS_CANCELED: 'Cancelado' }

function toMatch(e: any, leagueFallback = ''): Match {
  const c = e.competitions?.[0] ?? {}
  const side = (ha: string) => c.competitors?.find((x: any) => x.homeAway === ha) ?? {}
  const h = side('home')
  const a = side('away')
  const st = c.status ?? e.status ?? {}
  const state = (st.type?.state ?? 'pre') as Match['state']
  const score = (t: any) => (t.score?.displayValue ?? (typeof t.score === 'string' ? t.score : t.score?.value != null ? String(t.score.value) : undefined))
  return {
    at: Date.parse(e.date),
    league: leagueName(e.league?.name ?? c.type?.text ?? leagueFallback),
    home: h.team?.shortDisplayName ?? h.team?.displayName ?? '?',
    away: a.team?.shortDisplayName ?? a.team?.displayName ?? '?',
    homeScore: state === 'pre' ? undefined : score(h),
    awayScore: state === 'pre' ? undefined : score(a),
    venue: c.venue?.fullName ?? '',
    status: STATUS_PT[st.type?.name] ?? (state === 'in' ? st.displayClock || st.type?.shortDetail || 'Ao vivo' : st.type?.shortDetail ?? ''),
    state
  }
}

export async function teamMatches(name: string, kind: 'proximos' | 'resultados', limit = 5): Promise<{ team: string; matches: Match[] } | null> {
  const team = await findTeam(name)
  if (!team) return null
  const j = await cached(`sched:${team.id}:${kind}`, 10 * 60_000, () =>
    getJson(`https://site.api.espn.com/apis/site/v2/sports/soccer/all/teams/${team.id}/schedule${kind === 'proximos' ? '?fixture=true' : ''}`)
  )
  const all: Match[] = (j.events ?? []).map((e: any) => toMatch(e))
  const list = all
    .filter((m) => (kind === 'proximos' ? m.state !== 'post' : m.state === 'post'))
    .sort((a, b) => (kind === 'proximos' ? a.at - b.at : b.at - a.at))
    .slice(0, limit)
  return { team: String(j.team?.displayName ?? team.name), matches: list }
}

export async function leagueToday(league: string): Promise<{ league: string; matches: Match[] }> {
  const l = norm(league)
  const ALIASES: [RegExp, string][] = [
    [/serie b|segunda divisao/, 'serie b'],
    [/italia|italiano|serie a ita/, 'serie a italiana'],
    [/copa do brasil/, 'copa do brasil'],
    [/liberta/, 'libertadores'],
    [/sul.?americana|sudamericana/, 'sul-americana'],
    [/carioca/, 'carioca'],
    [/paulist/, 'paulista'],
    [/champions/, 'champions'],
    [/premier|ingles/, 'premier'],
    [/laliga|espanhol/, 'laliga'],
    [/bundesliga|alemao/, 'bundesliga'],
    [/mundial/, 'mundial']
  ]
  const key = ALIASES.find(([re]) => re.test(l))?.[1] ?? 'brasileirao'
  const code = LEAGUES[key]
  const j = await cached(`board:${code}`, 60_000, () => getJson(`https://site.api.espn.com/apis/site/v2/sports/soccer/${code}/scoreboard`))
  const name = j.leagues?.[0]?.name ?? key
  return { league: leagueName(name), matches: (j.events ?? []).map((e: any) => toMatch(e, name)) }
}

const when = (at: number) => new Date(at).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

export function matchLine(m: Match, withDate = true): string {
  const score = m.homeScore != null ? `${m.home} ${m.homeScore} x ${m.awayScore} ${m.away}` : `${m.home} x ${m.away}`
  const live = m.state === 'in' ? ` (AO VIVO, ${m.status})` : ''
  return `${withDate ? `${when(m.at)}: ` : ''}${score}${live}${m.league ? `, ${m.league}` : ''}`
}

/** Para o briefing: jogo do time padrão hoje, se tiver. */
export async function teamToday(): Promise<string> {
  const name = process.env.KAIROS_TIME?.trim()
  if (!name) return ''
  const r = await teamMatches(name, 'proximos', 2).catch(() => null)
  const m = r?.matches.find((x) => new Date(x.at).toDateString() === new Date().toDateString())
  return m ? `Hoje tem jogo do ${r!.team}: ${matchLine(m, false)}, às ${new Date(m.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.` : ''
}

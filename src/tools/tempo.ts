// Data, hora e clima.

import { getJson, text, tool } from './tool.ts'

export const dataEHora = tool('data_e_hora', 'Data, dia da semana e hora atuais.', {}, [], async () =>
  new Date().toLocaleString('pt-BR', { dateStyle: 'full', timeStyle: 'short' })
)

// Clima pelo Open-Meteo: grátis e sem chave.
const WEATHER_CODES: Record<number, string> = {
  0: 'céu limpo', 1: 'quase limpo', 2: 'parcialmente nublado', 3: 'nublado',
  45: 'neblina', 48: 'neblina', 51: 'garoa fraca', 53: 'garoa', 55: 'garoa forte',
  61: 'chuva fraca', 63: 'chuva', 65: 'chuva forte', 80: 'pancadas de chuva',
  81: 'pancadas de chuva', 82: 'pancadas fortes', 95: 'trovoadas', 96: 'trovoadas com granizo', 99: 'trovoadas com granizo'
}

export const previsaoDoTempo = tool(
  'previsao_do_tempo',
  'Tempo agora e previsão dos próximos dias numa cidade.',
  { cidade: text('Nome da cidade, ex.: "Campos dos Goytacazes" ou "São Paulo"') },
  [],
  async ({ cidade }) => {
    const city = String(cidade || process.env.KAIROS_CITY || '').trim()
    if (!city) return 'Não sei de qual cidade. Pergunte ao usuário.'
    const geo = await getJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=pt`)
    const place = geo?.results?.[0]
    if (!place) return `Não encontrei a cidade "${city}".`
    const w = await getJson(
      `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
        '&current=temperature_2m,apparent_temperature,weather_code' +
        '&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&forecast_days=3&timezone=auto'
    )
    const now = w.current
    const days = (w.daily.time as string[]).map((day, i) => {
      const label = i === 0 ? 'hoje' : i === 1 ? 'amanhã' : new Date(day + 'T12:00').toLocaleDateString('pt-BR', { weekday: 'long' })
      return `${label}: ${Math.round(w.daily.temperature_2m_min[i])} a ${Math.round(w.daily.temperature_2m_max[i])} °C, ${WEATHER_CODES[w.daily.weather_code[i]] ?? 'tempo variável'}, ${w.daily.precipitation_probability_max[i] ?? 0}% de chance de chuva`
    })
    return [
      `${place.name} (${place.admin1 ?? place.country}): agora ${Math.round(now.temperature_2m)} °C, sensação de ${Math.round(now.apparent_temperature)} °C, ${WEATHER_CODES[now.weather_code] ?? 'tempo variável'}.`,
      ...days
    ].join('\n')
  }
)

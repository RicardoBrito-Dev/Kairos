// A TV LG da sala pelo chat: "liga a TV", "abre o YouTube na TV", "coloca lofi no YouTube da TV",
// "aumenta o volume", "muda pra HDMI 2", "manda um aviso na TV".

import { apps, BUTTONS, command, diagnose, inputs, launch, pair, playYoutube, powerOn, press, savedTv, status, typeText } from '../lgtv.ts'
import { emitUi } from '../ui.ts'
import { choice, text, tool } from './tool.ts'

const ACTIONS = ['diagnostico', 'conectar', 'ligar', 'desligar', 'status', 'volume', 'aumentar_volume', 'diminuir_volume', 'mudo', 'tirar_mudo', 'abrir_app', 'youtube', 'abrir_site', 'mensagem', 'entrada', 'botao', 'pausar', 'continuar', 'apagar_tela', 'listar_apps', 'digitar']

export const tvLg = tool(
  'tv_lg',
  'Controla a TV LG (webOS) da casa pela rede: ligar/desligar, volume, mudo, abrir app (YouTube, Netflix, Globoplay…), tocar um vídeo do YouTube na TV pelo nome, abrir site no navegador da TV, mandar aviso na tela, trocar entrada (HDMI), botões do controle (setas, OK, voltar, home), pausar/continuar e apagar só a tela. Primeira vez: "conectar" (a TV pede para aceitar na tela). Se algo não funcionar: "diagnostico". Não é a aba TV do Kairos (essa é a ferramenta tv).',
  {
    acao: choice('O que fazer', ACTIONS),
    valor: text(
      'volume: 0 a 100 (ou quanto subir/descer). abrir_app: nome do app. youtube: o que procurar. abrir_site: endereço. mensagem: o texto. digitar: o texto para o campo de busca aberto na TV. entrada: "HDMI 1"/"HDMI 2". botao: ' +
        BUTTONS.slice(0, 12).join(', ') +
        '…'
    )
  },
  ['acao'],
  async ({ acao, valor }) => {
    const v = String(valor ?? '').trim()
    try {
      switch (acao) {
        case 'digitar':
          if (!v) return 'Faltou o texto.'
          await typeText(v, { enter: true })
          return `Digitei "${v}" na TV (precisa estar com o campo de busca aberto nela).`
        case 'diagnostico':
          return (await diagnose()).join('\n')
        case 'conectar': {
          const where = await pair(() => emitUi({ tab: '', toast: '📺 Aceite o pedido do Kairos na tela da TV (use o controle).' }))
          return `Conectado à ${where}. A partir de agora dá pra controlar sem pedir de novo.`
        }
        case 'ligar':
          return await powerOn()
        case 'desligar':
          await command('system/turnOff')
          return 'TV desligada.'
        case 'status': {
          const s = await status()
          return `TV ${s.model ?? ''} em ${s.ip}: ${s.app ? `no app ${s.app}` : 'ligada'}${s.volume != null ? `, volume ${s.volume}` : ''}${s.muted ? ' (no mudo)' : ''}.`
        }
        case 'volume': {
          const n = Math.max(0, Math.min(100, Math.round(Number(v.replace(/[^\d]/g, '')))))
          if (!Number.isFinite(n) || !v) return 'Diga o volume (0 a 100).'
          await command('audio/setVolume', { volume: n })
          return `Volume da TV em ${n}.`
        }
        case 'aumentar_volume':
        case 'diminuir_volume': {
          const steps = Math.max(1, Math.min(20, Number(v.replace(/[^\d]/g, '')) || 3))
          const s = await status().catch(() => null)
          if (s?.volume != null) {
            const n = Math.max(0, Math.min(100, s.volume + (acao === 'aumentar_volume' ? steps : -steps)))
            await command('audio/setVolume', { volume: n })
            return `Volume da TV: ${s.volume} → ${n}.`
          }
          for (let i = 0; i < steps; i++) await command(acao === 'aumentar_volume' ? 'audio/volumeUp' : 'audio/volumeDown')
          return `Volume ${acao === 'aumentar_volume' ? 'aumentado' : 'diminuído'}.`
        }
        case 'mudo':
        case 'tirar_mudo':
          await command('audio/setMute', { mute: acao === 'mudo' })
          return acao === 'mudo' ? 'TV no mudo.' : 'Som da TV de volta.'
        case 'abrir_app': {
          if (!v) return 'Qual app?'
          return `Abri ${await launch(v)} na TV.`
        }
        case 'youtube': {
          if (!v) return 'O que procurar no YouTube?'
          return `Tocando "${await playYoutube(v)}" no YouTube da TV.`
        }
        case 'abrir_site': {
          if (!/^https?:\/\//i.test(v) && !/^[\w-]+(\.[\w-]+)+/.test(v)) return 'Diga o endereço do site.'
          const url = /^https?:\/\//i.test(v) ? v : `https://${v}`
          await command('system.launcher/open', { target: url })
          return `Abri ${url} no navegador da TV.`
        }
        case 'mensagem':
          if (!v) return 'Qual mensagem?'
          await command('system.notifications/createToast', { message: v.slice(0, 200) })
          return 'Mensagem mostrada na TV.'
        case 'entrada': {
          const list = await inputs()
          const n = v.toLowerCase().replace(/\s+/g, '')
          const hit = list.find((i) => i.id.toLowerCase().replace(/_/g, '') === n || i.label.toLowerCase().replace(/\s+/g, '') === n) ?? list.find((i) => i.label.toLowerCase().replace(/\s+/g, '').includes(n) || i.id.toLowerCase().includes(n))
          if (!hit) return `Não achei a entrada "${v}". Tem: ${list.map((i) => `${i.label}${i.connected ? ' (com aparelho)' : ''}`).join(', ')}.`
          await command('tv/switchInput', { inputId: hit.id })
          return `TV na entrada ${hit.label}.`
        }
        case 'botao': {
          const names = v.toUpperCase().split(/[\s,]+/).filter(Boolean).slice(0, 10)
          const PT: Record<string, string> = { OK: 'ENTER', CIMA: 'UP', BAIXO: 'DOWN', ESQUERDA: 'LEFT', DIREITA: 'RIGHT', VOLTAR: 'BACK', INICIO: 'HOME', INÍCIO: 'HOME', SAIR: 'EXIT' }
          for (const n of names) {
            await press(PT[n] ?? n)
            await new Promise((r) => setTimeout(r, 250))
          }
          return `Apertei ${names.join(', ')}.`
        }
        case 'pausar':
          await command('media.controls/pause')
          return 'Pausado.'
        case 'continuar':
          await command('media.controls/play')
          return 'Continuando.'
        case 'apagar_tela':
          await command('com.webos.service.tvpower/power/turnOffScreen').catch(() => command('com.webos.service.tv.power/turnOffScreen'))
          return 'Tela apagada (o som continua). Aperte qualquer botão do controle para voltar.'
        case 'listar_apps': {
          const list = await apps()
          return `Apps na TV: ${list.map((a) => a.title).join(', ')}.`
        }
      }
      return `Ação desconhecida: ${acao}`
    } catch (e) {
      const msg = (e as Error).message
      const off = /não respondeu|não consegui falar|ECONNREFUSED|EHOSTUNREACH|ETIMEDOUT/i.test(msg)
      return `Não deu: ${msg}${off && acao !== 'ligar' && savedTv().mac ? ' (se a TV estiver desligada, peça "liga a TV")' : ''}`
    }
  }
)

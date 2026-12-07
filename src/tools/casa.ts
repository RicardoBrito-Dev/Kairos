// Encomendas e rede de casa pelo chat.

import { addPackage, apiKey, describePackage, listPackages, refreshPackages, removePackages, trackUrl } from '../packages.ts'
import { cachedScan, deviceLabel, scanNetwork, setNickname, wakeDevice } from '../network.ts'
import { emitUi } from '../ui.ts'
import { choice, text, tool } from './tool.ts'

export const encomendas = tool(
  'encomendas',
  'Rastreio de encomendas (Correios, Jadlog, Loggi, AliExpress, Shopee e outras): adicionar um código com um nome ("o tênis", "pedido da Shopee"), ver como estão, remover. Avisa sozinho quando o status muda.',
  {
    acao: choice('O que fazer', ['adicionar', 'ver', 'remover']),
    codigo: text('adicionar: o código de rastreio. remover: o código ou um trecho do nome.'),
    nome: text('adicionar: um nome curto para reconhecer ("tênis Nike", "fone")')
  },
  ['acao'],
  async ({ acao, codigo, nome }) => {
    const code = String(codigo ?? '').trim()
    if (acao === 'adicionar') {
      if (!code) return 'Qual o código de rastreio?'
      const p = await addPackage(code, String(nome ?? '').trim())
      if (!apiKey()) return `Guardei ${p.name} (${p.code}). Pra eu acompanhar sozinho e avisar, ponha a chave grátis do 17TRACK em KAIROS_17TRACK no .env (veja o README). Por enquanto, o rastreio está em ${trackUrl(p.code)}`
      return `Acompanhando: ${describePackage(p)}. Aviso quando mudar.`
    }
    if (acao === 'remover') {
      const gone = removePackages(code)
      return gone.length ? `Removi: ${gone.map((p) => p.name).join(', ')}.` : `Nenhuma encomenda com "${code}".`
    }
    const list = apiKey() ? await refreshPackages().catch(() => listPackages()) : listPackages()
    emitUi({ tab: 'casa', section: 'encomendas' })
    if (!list.length) return 'Nenhuma encomenda cadastrada.'
    return `Encomendas (${list.length}):\n${list.map((p) => `- ${describePackage(p)}${apiKey() ? '' : ` → ${trackUrl(p.code)}`}`).join('\n')}`
  }
)

export const redeDeCasa = tool(
  'rede_de_casa',
  'Rede de casa (Wi-Fi): lista os aparelhos conectados agora (nome, fabricante, IP), dá apelido a um aparelho ("esse é a TV da sala") e liga aparelhos pela rede (Wake-on-LAN, se o aparelho tiver isso ativado).',
  {
    acao: choice('O que fazer', ['listar', 'apelido', 'ligar']),
    alvo: text('apelido/ligar: IP, MAC ou o nome atual do aparelho (como aparece na lista)'),
    nome: text('apelido: o nome novo ("TV da sala", "celular da mãe")')
  },
  ['acao'],
  async ({ acao, alvo, nome }) => {
    try {
      if (acao === 'ligar') return `Mandei o sinal para ligar ${await wakeDevice(String(alvo ?? ''))}. Só funciona se o aparelho estiver com "Wake-on-LAN"/"Ligar pela rede" ativado.`
      if (acao === 'apelido') {
        const q = String(alvo ?? '').trim().toLowerCase()
        const scan = cachedScan() ?? (await scanNetwork())
        const d = scan.devices.find((x) => x.ip === q || x.mac.toLowerCase() === q.replace(/-/g, ':')) ?? scan.devices.find((x) => deviceLabel(x).toLowerCase().includes(q))
        if (!d) return `Não achei "${alvo}" na rede.`
        setNickname(d.mac, String(nome ?? ''))
        return `Pronto: ${d.ip} agora é "${nome}".`
      }
      const scan = await scanNetwork()
      emitUi({ tab: 'casa', section: 'rede' })
      const on = scan.devices.filter((d) => d.online)
      return [
        `${on.length} aparelhos conectados agora na rede ${scan.iface.alias} (${scan.devices.length} vistos):`,
        ...scan.devices.map((d) => `- ${deviceLabel(d)}${d.hostname && d.nickname ? ` (${d.hostname})` : ''} · ${d.ip} · ${d.vendor}${d.online ? '' : ' · visto há pouco'}${d.self ? ' · este PC' : ''}${d.gateway ? ' · roteador' : ''}`),
        'MAC privado costuma ser celular. Se aparecer algo que você não reconhece, troque a senha do Wi-Fi.'
      ].join('\n')
    } catch (e) {
      return `Não deu: ${(e as Error).message}`
    }
  }
)

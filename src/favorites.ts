// Favoritos: canais, filmes, rádios e câmeras. Ficam em favoritos.json na pasta de dados do Kairos.
// Guarda o item inteiro (link, logo…) para tocar de novo sem precisar buscar.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir } from './memory.ts'

export type FavKind = 'canal' | 'filme' | 'radio' | 'camera'
export const FAV_KINDS: FavKind[] = ['canal', 'filme', 'radio', 'camera']

export interface Favorite {
  kind: FavKind
  id: string
  name: string
  /** O item completo (canal, filme, rádio ou câmera) como a página usa. */
  data: Record<string, unknown>
  at: number
}

function file(): string {
  const dir = dataDir()
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return join(dir, 'favoritos.json')
}

export function listFavorites(kind?: FavKind): Favorite[] {
  try {
    const list: Favorite[] = JSON.parse(readFileSync(file(), 'utf-8'))
    return Array.isArray(list) ? list.filter((f) => !kind || f.kind === kind) : []
  } catch {
    return []
  }
}

export function addFavorite(kind: FavKind, id: string, name: string, data: Record<string, unknown>): Favorite {
  if (!FAV_KINDS.includes(kind)) throw new Error('tipo de favorito inválido')
  if (!id) throw new Error('favorito sem id')
  const fav: Favorite = { kind, id: String(id).slice(0, 200), name: String(name).slice(0, 120), data, at: Date.now() }
  const list = listFavorites().filter((f) => !(f.kind === kind && f.id === fav.id))
  // Limite generoso, para o arquivo não crescer sem fim.
  writeFileSync(file(), JSON.stringify([fav, ...list].slice(0, 300), null, 2), 'utf-8')
  return fav
}

export function removeFavorite(kind: string, id: string): boolean {
  const list = listFavorites()
  const next = list.filter((f) => !(f.kind === kind && f.id === id))
  writeFileSync(file(), JSON.stringify(next, null, 2), 'utf-8')
  return next.length !== list.length
}

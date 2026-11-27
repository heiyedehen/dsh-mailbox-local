// 投递用的消息构造：优先用宿主自己的 createUserMessage，拿不到就用等价对象。
// （跟心跳插件同一套路：profile 里没有 @deepseek-ai/dsh-llm，只能从宿主树里找。）
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'

let cached = null
let tried = false

const CANDIDATES = () => {
  const list = []
  const res = process.resourcesPath
  if (res) list.push(join(res, 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-llm', 'lib', 'index.js'))
  const appData = process.env.APPDATA
  if (appData) list.push(join(appData, 'npm', 'node_modules', '@deepseek-ai', 'dsh-llm', 'lib', 'index.js'))
  const home = process.env.DSH_HOME || join(process.env.USERPROFILE || process.env.HOME || '.', '.dsh')
  list.push(join(home, 'profiles', 'desktop', 'node_modules', '@deepseek-ai', 'dsh-llm', 'lib', 'index.js'))
  return list
}

export function fallbackTextSummary(text, max = 120) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim()
  return flat.length <= max ? flat : flat.slice(0, max - 1) + '…'
}

export async function loadCreateUserMessage(log = () => {}) {
  if (tried) return cached
  tried = true
  for (const p of CANDIDATES()) {
    try {
      const mod = await import(pathToFileURL(p).href)
      const fn = mod?.createUserMessage
      if (typeof fn === 'function') { cached = fn; return cached }
    } catch {}
  }
  log('信箱：没找到宿主的 createUserMessage，用本地等价实现')
  cached = null
  return cached
}

export function fallback(input) {
  const content = Array.isArray(input?.content)
    ? input.content
    : [{ type: 'text', text: String(input?.text || '') }]
  return {
    id: randomUUID(),
    role: 'user',
    content,
    source: input?.source || { kind: 'mailbox', form: 'notice', summary: '' },
  }
}

export async function buildMessage({ text, summary }, log) {
  const create = await loadCreateUserMessage(log)
  const source = { kind: 'mailbox', form: 'notice', summary: summary || fallbackTextSummary(text) }
  if (typeof create === 'function') {
    try {
      return create({ content: [{ type: 'text', text }], source })
    } catch {}
  }
  return fallback({ content: [{ type: 'text', text }], source })
}

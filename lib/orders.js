// 工单：只认「工单*.md」这些文件本身，不依赖任何汇总表。
// 状态读文件里那行「状态：…」；有 ## 回执 且回执里有内容，一律按已完成算。
import { readdir, readFile, stat, writeFile, mkdir } from 'node:fs/promises'
import { basename, join } from 'node:path'

export const ORDER_FILE_RE = /^工单.*\.md$/i
export const ORDER_SKIP_RE = /^工单看板\.md$/i
const STATUSES = ['待办', '进行中', '已完成', '搁置']
const TEAM = ['主对话', '工作鱼', '测试鱼', '看画面的鹿野']

export function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function dayStamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
}

export function orderFileNameOf(name) {
  const t = String(name || '')
    .replace(/[\\/:*?"<>|\r\n\t]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)
  return `工单-${t || '未命名'}.md`
}

export function parseOrderText(file, text) {
  const all = String(text || '').replace(/\r\n/g, '\n')
  const lines = all.split('\n')
  const h1 = lines.find((l) => /^#\s+\S/.test(l))
  let title = h1 ? h1.replace(/^#\s+/, '').trim() : ''
  if (!title) title = file.replace(/^工单-/, '').replace(/\.md$/i, '')
  let status = ''
  // 状态行可能在正文、也可能在引用块里（> **状态：做完了**），行首不固定
  for (const l of lines) {
    const m = l.match(/状态\s*[：:]\s*\**\s*(待办|进行中|已完成|搁置|做完了|做完了，不用再派活|已做完|完成)/)
    if (m) {
      const raw = m[1]
      status = /待办/.test(raw) ? '待办'
        : /进行中/.test(raw) ? '进行中'
        : /搁置/.test(raw) ? '搁置'
        : '已完成'
      break
    }
  }
  // 回执：新工单写「## 回执」，老工单常写成「## 记录 / ## 改完 / ## 结果 / ## 收尾」
  const idx = lines.findIndex((l) => /^#{2,3}\s*(回执|记录|改完|结果|收尾)/.test(l))
  let receipt = ''
  if (idx >= 0) receipt = lines.slice(idx + 1).join('\n').trim()
  const hasReceipt = Boolean(receipt)
  if (hasReceipt) status = '已完成'
  if (!status) status = hasReceipt ? '已完成' : '待办'
  return { file, title, status, hasReceipt, receipt }
}

export async function readOrder(dir, file) {
  const name = String(file || '')
  if (!name || basename(name) !== name) throw new Error('只认同目录下的文件名')
  if (!ORDER_FILE_RE.test(name) || ORDER_SKIP_RE.test(name)) throw new Error('只认「工单*.md」这些文件')
  const full = join(dir, name)
  const st = await stat(full)
  if (!st.isFile()) throw new Error('不是文件')
  const text = await readFile(full, 'utf8')
  const parsed = parseOrderText(name, text)
  return { ...parsed, text, lines: text.split(/\r?\n/).length, mtime: st.mtimeMs, size: st.size }
}

export async function listOrders(dir) {
  let names = []
  try {
    names = await readdir(dir)
  } catch {
    return { dir, missing: true, orders: [] }
  }
  const orders = []
  for (const name of names) {
    if (!ORDER_FILE_RE.test(name) || ORDER_SKIP_RE.test(name)) continue
    try {
      const full = join(dir, name)
      const st = await stat(full)
      if (!st.isFile()) continue
      const text = await readFile(full, 'utf8')
      const p = parseOrderText(name, text)
      orders.push({
        file: name,
        title: p.title,
        status: p.status,
        hasReceipt: p.hasReceipt,
        mtime: st.mtimeMs,
        size: st.size,
      })
    } catch {
      // 单个文件读不了就当没看见，不连累其它
    }
  }
  orders.sort((a, b) => b.mtime - a.mtime)
  return { dir, missing: false, orders }
}

export function countOrders(orders) {
  const c = { doing: 0, todo: 0, held: 0, done: 0, all: orders.length }
  for (const o of orders) {
    if (o.status === '进行中') c.doing++
    else if (o.status === '待办') c.todo++
    else if (o.status === '搁置') c.held++
    else c.done++
  }
  return c
}

export function orderTemplate({ title, assignee, body } = {}) {
  const who = String(assignee || '').trim() || '（写谁在做：主对话 / 工作鱼 / 测试鱼…）'
  const t = String(title || '').trim() || '（一句话说清要做什么）'
  const b = String(body || '').trim() || '（背景、边界、做到什么算完；有坑先说）'
  return [
    `# ${t}`,
    '',
    '状态：待办',
    `接手：${who}`,
    '',
    '## 要做什么',
    '',
    b,
    '',
    '（做完再补一节「## 回执」：改了什么、跟工单不一样的、怎么验的、产物。没回执的工单不算做完。）',
    '',
    '## 回执',
    '',
  ].join('\n')
}

export async function createOrder(dir, { title, assignee, body } = {}) {
  await mkdir(dir, { recursive: true })
  const text = orderTemplate({ title, assignee, body })
  const head = String(title || '').trim()
  const base = head ? orderFileNameOf(head) : `工单-${dayStamp()}-新工单.md`
  let name = base
  for (let i = 2; i < 100; i++) {
    try {
      await stat(join(dir, name))
      name = base.replace(/\.md$/i, `-${i}.md`)
    } catch {
      break
    }
  }
  const full = join(dir, name)
  await writeFile(full, text, 'utf8')
  return { file: name, path: full, text }
}

const SECTION_TITLES = [
  ['changes', '改了什么'],
  ['differences', '跟工单不一样的地方'],
  ['verified', '怎么验的'],
  ['product', '产物'],
]

function bullet(text) {
  const lines = String(text || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  if (!lines.length) return []
  return lines.map((l) => (/^[-*]\s/.test(l) ? l : `- ${l}`))
}

export async function writeReceipt(dir, file, parts = {}) {
  const order = await readOrder(dir, file)
  const lines = order.text.replace(/\r\n/g, '\n').split('\n')
  const idx = lines.findIndex((l) => /^##\s*回执/.test(l))
  const head = (idx >= 0 ? lines.slice(0, idx) : lines.slice()).slice()
  while (head.length && !head[head.length - 1].trim()) head.pop()
  // 状态行换成已完成，没有就补一行
  let found = false
  for (let i = 0; i < head.length; i++) {
    if (/状态\s*[：:]/.test(head[i])) {
      head[i] = `状态：已完成（${stamp()} 写回执）`
      found = true
      break
    }
  }
  if (!found) {
    const h1 = head.findIndex((l) => /^#\s+\S/.test(l))
    head.splice(h1 >= 0 ? h1 + 1 : 0, 0, '', `状态：已完成（${stamp()} 写回执）`)
  }
  const receipt = ['## 回执', '']
  for (const [key, label] of SECTION_TITLES) {
    const items = bullet(parts[key])
    if (!items.length) continue
    receipt.push(`**${label}**`, '')
    receipt.push(...items, '')
  }
  const text = head.join('\n') + '\n\n' + receipt.join('\n')
  await writeFile(join(dir, basename(order.file)), text, 'utf8')
  return { file: order.file, text }
}

export const ORDER_STATUSES = STATUSES
export const ORDER_TEAM = TEAM

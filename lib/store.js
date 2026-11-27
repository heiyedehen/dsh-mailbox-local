// 信箱的存储层：跟 toolkit/mailbox.mjs 同一套格式，插件自带一份，不跨目录依赖。
import { readdir, readFile, writeFile, rename, mkdir, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'

export const MAX_AGE_HOURS = 24

export const dirOf = (root) => ({
  root,
  inbox: join(root, 'inbox'),
  done: join(root, 'done'),
  expired: join(root, 'expired'),
})

const pad = (n) => String(n).padStart(2, '0')

export function stamp(ms = Date.now()) {
  const d = new Date(ms)
  const off = -d.getTimezoneOffset()
  const sign = off >= 0 ? '+' : '-'
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`
}

const clean = (s, max = 40) => String(s || '').replace(/[\\/:*?"<>|\r\n]/g, '_').trim().slice(0, max) || '匿名'

export function fileNameOf(from, to, ms = Date.now()) {
  const d = new Date(ms)
  const ts = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  return `${ts}-${clean(from)}__${clean(to)}-${randomBytes(2).toString('hex')}.md`
}

export function render(msg) {
  const head = ['---', `from: ${msg.from}`, `to: ${msg.to}`, `at: ${msg.at}`, `kind: ${msg.kind || 'note'}`]
  if (msg.ref) head.push(`ref: ${String(msg.ref).replace(/\r?\n/g, ' ')}`)
  head.push('status: new', '---', '')
  return head.join('\n') + String(msg.text || '').trimEnd() + '\n'
}

export function parse(raw, name = '') {
  const text = String(raw || '')
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (!m) return { name, id: name.replace(/\.md$/, ''), from: '', to: '', at: '', kind: 'note', ref: '', status: 'new', body: text.trim() }
  const meta = {}
  for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(':')
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim()
  }
  return {
    name,
    id: name.replace(/\.md$/, ''),
    from: meta.from || '',
    to: meta.to || '',
    at: meta.at || '',
    kind: meta.kind || 'note',
    ref: meta.ref || '',
    status: meta.status || 'new',
    note: meta.note || '',
    doneAt: meta.doneAt || '',
    body: text.slice(m[0].length).trim(),
  }
}

const HEAD_ORDER = ['from', 'to', 'at', 'kind', 'ref', 'status', 'note', 'doneAt']

/** 改文件头（送达状态、处理时间）。只动 front-matter，正文一个字不改。 */
export async function setMeta(id, patch = {}, root) {
  const f = await find(id, root)
  const raw = await readFile(f.path, 'utf8')
  const msg = parse(raw, f.name)
  const meta = {
    from: msg.from,
    to: msg.to,
    at: msg.at,
    kind: msg.kind,
    ref: msg.ref,
    status: msg.status,
    ...(msg.note ? { note: msg.note } : {}),
    ...(msg.doneAt ? { doneAt: msg.doneAt } : {}),
    ...patch,
  }
  const one = (v) => String(v).replace(/\r?\n/g, ' ').trim()
  const head = ['---']
  for (const k of HEAD_ORDER) {
    if (meta[k] !== undefined && meta[k] !== '') head.push(`${k}: ${one(meta[k])}`)
  }
  for (const [k, v] of Object.entries(meta)) {
    if (HEAD_ORDER.includes(k)) continue
    if (v === undefined || v === '') continue
    head.push(`${k}: ${one(v)}`)
  }
  head.push('---', '')
  const out = head.join('\n') + msg.body + '\n'
  const tmp = f.path + '.tmp'
  await writeFile(tmp, out, 'utf8')
  await rename(tmp, f.path)
  return { ok: true, id: msg.id, status: meta.status || '', path: f.path }
}

export async function ensure(root) {
  const d = dirOf(root)
  for (const p of [d.inbox, d.done, d.expired]) await mkdir(p, { recursive: true })
  return d
}

export async function send({ from, to, kind = 'note', ref = '', text = '' }, root) {
  const f = String(from || '').trim()
  const t = String(to || '').trim()
  if (!f) throw new Error('要写 from（谁发的）')
  if (!t) throw new Error('要写 to（发给谁）')
  if (!String(text).trim()) throw new Error('正文不能为空')
  const d = await ensure(root)
  const at = stamp()
  const name = fileNameOf(f, t)
  const p = join(d.inbox, name)
  const tmp = p + '.tmp'
  await writeFile(tmp, render({ from: f, to: t, at, kind, ref, text }), 'utf8')
  await rename(tmp, p)
  return { ok: true, path: p, id: name.replace(/\.md$/, ''), at }
}

async function readDir(folder) {
  let names = []
  try { names = await readdir(folder) } catch { return [] }
  const out = []
  for (const n of names.filter((x) => x.endsWith('.md'))) {
    try { out.push(parse(await readFile(join(folder, n), 'utf8'), n)) } catch {}
  }
  return out.sort((a, b) => String(b.at).localeCompare(String(a.at)))
}

export async function list({ to = '', from = '', box = 'inbox' } = {}, root) {
  const d = dirOf(root)
  const folder = box === 'done' ? d.done : box === 'expired' ? d.expired : d.inbox
  const all = await readDir(folder)
  const wantTo = String(to || '').trim()
  const wantFrom = String(from || '').trim()
  let items = all
  if (wantTo) items = items.filter((m) => m.to === wantTo)
  if (wantFrom) items = items.filter((m) => m.from === wantFrom)
  return { ok: true, box, folder, count: items.length, items }
}

export async function find(id, root) {
  const d = dirOf(root)
  const key = String(id || '').replace(/\.md$/, '').trim()
  if (!key) throw new Error('要一个 id')
  for (const folder of [d.inbox, d.done, d.expired]) {
    let names = []
    try { names = await readdir(folder) } catch {}
    const hit = names.find((n) => n === key + '.md') || names.find((n) => n.startsWith(key))
    if (hit) return { folder, name: hit, path: join(folder, hit), msg: parse(await readFile(join(folder, hit), 'utf8'), hit) }
  }
  throw new Error(`没有这封信：${key}`)
}

export async function read(id, root) {
  const d = dirOf(root)
  const f = await find(id, root)
  const box = f.folder === d.done ? 'done' : f.folder === d.expired ? 'expired' : 'inbox'
  return { ok: true, box, ...f.msg }
}

export async function done(id, root) {
  const f = await find(id, root)
  const d = dirOf(root)
  if (f.folder !== d.inbox) return { ok: true, moved: false, box: f.folder === d.done ? 'done' : 'expired', name: f.name }
  const target = join(d.done, f.name)
  try { await rename(f.path, target) } catch (error) { return { ok: false, error: String(error?.message || error) } }
  return { ok: true, moved: true, name: f.name, path: target }
}

export async function expire({ hours = MAX_AGE_HOURS } = {}, root) {
  const d = await ensure(root)
  let names = []
  try { names = await readdir(d.inbox) } catch { return { ok: true, moved: [] } }
  const moved = []
  const cutoff = Date.now() - hours * 3600 * 1000
  for (const n of names.filter((x) => x.endsWith('.md'))) {
    const p = join(d.inbox, n)
    try {
      const info = await stat(p)
      if (info.mtimeMs < cutoff) { await rename(p, join(d.expired, n)); moved.push(n) }
    } catch {}
  }
  return { ok: true, moved }
}

export async function sweepTmp(root) {
  const d = dirOf(root)
  const gone = []
  for (const folder of [d.inbox, d.done, d.expired]) {
    let names = []
    try { names = await readdir(folder) } catch { continue }
    for (const n of names.filter((x) => x.endsWith('.tmp'))) {
      try { await unlink(join(folder, n)); gone.push(n) } catch {}
    }
  }
  return gone
}

/** 还没收下的信（给「到点扫一遍」用） */
export async function pending(root) {
  const d = dirOf(root)
  return readDir(d.inbox)
}

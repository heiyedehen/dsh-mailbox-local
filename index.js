// 同机信箱：两只鱼之间派活 / 回执，不靠人转手。
//
// · 信落在 <dir>/{inbox,done,expired}，一条一个 .md
// · 收件人按「名字」找（会话标题），找不到再当会话 id
// · 每 scanSeconds 扫一遍：过期的挪走；新信给收件会话投一句 notice
// · 收信方用 mailbox_done 把信搬进 done —— rename 抢锁，谁先搬谁处理
import { join, dirname, resolve, basename } from 'node:path'
import {
  readFile,
  readdir,
  stat,
  mkdir,
  writeFile,
} from 'node:fs/promises'
import * as store from './lib/store.js'
import { buildMessage, fallbackTextSummary } from './lib/message.js'

export const name = 'dsh-mailbox'
export const inject = ['tools', 'agents', 'sessions', 'webServer']

const DSH_HOME = process.env.DSH_HOME || join(process.env.USERPROFILE || process.env.HOME || '.', '.dsh')
const PROJ_DIR = join(DSH_HOME, 'storages', 'session_projcache', 'sessions')

const DEFAULTS = {
  dir: '',
  ordersFile: '',
  expireHours: store.MAX_AGE_HOURS,
  scanSeconds: 20,
  notify: true,
}

function normaliseConfig(raw) {
  const cfg = { ...DEFAULTS, ...(raw || {}) }
  if (!cfg.dir) cfg.dir = join(DSH_HOME, 'mailbox')
  cfg.expireHours = Math.max(1, Math.floor(Number(cfg.expireHours) || store.MAX_AGE_HOURS))
  cfg.scanSeconds = Math.min(300, Math.max(5, Math.floor(Number(cfg.scanSeconds) || 20)))
  cfg.notify = cfg.notify !== false
  return cfg
}

const titleCache = new Map()

export async function sessionTitleOf(sessionId) {
  if (!sessionId) return ''
  if (titleCache.has(sessionId)) return titleCache.get(sessionId)
  let title = ''
  try {
    const raw = await readFile(join(PROJ_DIR, `${sessionId}.json`), 'utf8')
    const val = JSON.parse(raw)?.record?.rows?.title?.val
    if (typeof val === 'string' && val.trim()) title = val.trim()
  } catch {}
  titleCache.set(sessionId, title)
  return title
}

function liveAgents(ctx) {
  try {
    const arr = typeof ctx.agents?.list === 'function' ? ctx.agents.list() : []
    return Array.from(arr || []).filter((a) => {
      const origin = a?.session?.header?.origin
      return origin !== 'subagent'
    })
  } catch {
    return []
  }
}

async function liveSessions(ctx) {
  const out = []
  const seen = new Set()
  for (const agent of liveAgents(ctx)) {
    const sid = agent?.session?.id || agent?.id
    if (!sid || seen.has(sid)) continue
    seen.add(sid)
    const title = agent?.session?.header?.title || (await sessionTitleOf(sid)) || `会话 ${sid.slice(-8)}`
    out.push({ sessionId: sid, title: String(title).trim(), agent })
  }
  return out
}

export async function resolveTarget(ctx, to) {
  const want = String(to || '').trim()
  if (!want) return { error: 'to 不能空' }
  const sessions = await liveSessions(ctx)
  const exactId = sessions.find((s) => s.sessionId === want)
  if (exactId) return { target: exactId, by: 'id' }
  const byName = sessions.find((s) => s.title === want)
  if (byName) return { target: byName, by: 'name' }
  const byPrefix = sessions.find((s) => s.title.startsWith(want) || s.sessionId.endsWith(want))
  if (byPrefix) return { target: byPrefix, by: 'fuzzy' }
  if (typeof ctx.agents?.get === 'function') {
    try {
      const agent = ctx.agents.get(want)
      if (agent) {
        const title = agent?.session?.header?.title || (await sessionTitleOf(want)) || `会话 ${want.slice(-8)}`
        return { target: { sessionId: want, title, agent }, by: 'id' }
      }
    } catch {}
  }
  return { error: `找不到收件人：${want}（名字要对得上一条活着的会话，或直接给会话 id）` }
}

async function resolveAgentFor(ctx, sessionId) {
  const direct = typeof ctx.agents?.get === 'function' ? ctx.agents.get(sessionId) : undefined
  if (direct) return direct
  if (typeof ctx.sessionController?.resolveAgent === 'function') {
    const resolved = await ctx.sessionController.resolveAgent(sessionId)
    if (resolved && !('error' in resolved)) return resolved.agent
  }
  return undefined
}

export async function deliver(ctx, sessionId, mail, log = () => {}) {
  const agent = await resolveAgentFor(ctx, sessionId)
  if (!agent) return { ok: false, error: `会话不在了：${sessionId}` }
  const text = `${mail.from} 给你留了一封信${mail.kind === 'task' ? '（派活）' : ''}：${fallbackTextSummary(mail.body, 60)}`
  const message = await buildMessage({
    text,
    summary: `同机信箱 · ${mail.from}${mail.kind === 'task' ? ' · 派活' : ''}`,
  }, log)
  try {
    agent.followup(message)
    const flushed = await ctx.sessions.flush(agent.session)
    if (flushed === false) return { ok: false, error: 'flush 返回 false' }
    return { ok: true }
  } catch (error) {
    return { ok: false, error: String(error?.message || error) }
  }
}


// 默认看板：装好就有东西可看，而不是一片「读不到」。
const BOARD_TEMPLATE = [
  '# 工单看板',
  '',
  '这个文件是信箱第一次运行时创建的。你可以随便改，也可以换生成方式——',
  '只要还是个 markdown 表格，面板就认得。',
  '',
  '**第 1 列是状态**：\`进行中\` / \`待办\` / \`搁置\` / \`已完成\`。',
  '**第 2 列是标题**，后面三列分别是回执、最近改动、文件名。',
  '',
  '| 状态 | 工单 | 回执 | 最近改动 | 文件 |',
  '| --- | --- | --- | --- | --- |',
  '| 已完成 | 示例（可直接删掉这行）：一件事一行，做完在工单末尾加「## 回执」 | — | — | 工单-示例.md |',
  '',
].join('\n')

async function ensureBoardFile(cfg, log) {
  const override = await readBoardOverride(cfg)
  if (String(cfg.ordersFile || '').trim() || override) return // 指定过路径就不去碰
  const file = ordersPathOf(cfg)
  try {
    await stat(file)
    return
  } catch {}
  try {
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, BOARD_TEMPLATE, 'utf8')
    log('已创建工单看板：' + file)
  } catch (e) {
    log('建看板失败：' + String((e && e.message) || e))
  }
}

// ---------- 工单看板（只读） ----------
// 跟着「信箱」走：信箱管派活与回执，这里看工单进度。与「脚本与计划」无关。
function sameSiteAuth(request) {
  const headers = (request && request.headers) || {}
  const host = String(headers.host || '').toLowerCase()
  const origin = String(headers.origin || headers.referer || '').toLowerCase()
  if (!origin) return 'anonymous'
  if (origin === 'null') return 'deny'
  try {
    const o = new URL(origin)
    if (host && o.host.toLowerCase() === host) return 'anonymous'
    if (!host && (o.hostname === '127.0.0.1' || o.hostname === 'localhost')) return 'anonymous'
  } catch {}
  return 'deny'
}


// 面板里改路径时落在这里；优先级：运行时覆写 > 插件配置 ordersFile > 默认 <dir>/工单看板.md
function boardConfigPath(cfg) {
  return join(cfg.dir, 'board.json')
}

async function readBoardOverride(cfg) {
  try {
    const raw = await readFile(boardConfigPath(cfg), 'utf8')
    const j = JSON.parse(raw)
    const v = String((j && j.ordersFile) || '').trim()
    return v
  } catch {
    return ''
  }
}

async function writeBoardOverride(cfg, value) {
  const file = boardConfigPath(cfg)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, JSON.stringify({ ordersFile: value }, null, 2) + '\n', 'utf8')
}

function resolveBoardPath(cfg, override) {
  const v = String(override || '').trim()
  if (v) return resolve(v)
  const custom = String(cfg.ordersFile || '').trim()
  if (custom) return resolve(custom)
  return resolve(join(cfg.dir, '工单看板.md'))
}

function ordersPathOf(cfg, override = '') {
  return resolveBoardPath(cfg, override)
}

function countBoard(text) {
  const counts = { doing: 0, todo: 0, held: 0, done: 0 }
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.startsWith('|')) continue
    if (/^\|[\s:|-]+\|$/.test(line.replace(/ /g, ''))) continue
    const first = String(line.split('|')[1] || '').trim().replace(/`/g, '')
    if (first === '进行中') counts.doing++
    else if (first === '待办') counts.todo++
    else if (first === '搁置') counts.held++
    else if (first === '已完成') counts.done++
  }
  return counts
}

function registerOrders(ctx, cfg, log) {
  const send = (res, obj) => {
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(JSON.stringify(obj))
  }
  ctx.effect(() =>
    ctx.webServer.register({
      auth: sameSiteAuth,
      kind: 'exact',
      path: '/dsh-mailbox.orders',
      async handler(req, res) {
        const file = ordersPathOf(cfg, await readBoardOverride(cfg))
        try {
          const st = await stat(file)
          const text = await readFile(file, 'utf8')
          return send(res, { ok: true, file, at: st.mtimeMs, counts: countBoard(text), text })
        } catch (e) {
          log('orders: ' + String((e && e.message) || e))
          return send(res, { ok: false, error: '读不到工单看板：' + String((e && e.message) || e), file })
        }
      },
    }),
  )
  ctx.effect(() =>
    ctx.webServer.register({
      auth: sameSiteAuth,
      kind: 'exact',
      path: '/dsh-mailbox.order',
      async handler(req, res) {
        const u = new URL(req.url || '/', 'http://localhost')
        const name = String(u.searchParams.get('file') || '')
        if (!name || basename(name) !== name || !/\.md$/i.test(name)) {
          return send(res, { ok: false, error: '只认同目录下的 .md 文件名' })
        }
        const dir = dirname(ordersPathOf(cfg, await readBoardOverride(cfg)))
        const full = join(dir, name)
        try {
          const st = await stat(full)
          if (!st.isFile()) throw new Error('不是文件')
          const text = await readFile(full, 'utf8')
          return send(res, { ok: true, file: name, text })
        } catch (e) {
          return send(res, { ok: false, error: '读不到：' + String((e && e.message) || e), file: name })
        }
      },
    }),
  )
}


export function apply(ctx, rawConfig) {
  const cfg = normaliseConfig(rawConfig)
  const log = (line) => ctx.logger?.info?.(`[信箱] ${line}`)
  let disposed = false
  let timer = null
  let busy = false
  const notified = new Map()
  const output = (schema) => ({
    schema,
    render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
  })

  registerOrders(ctx, cfg, log)

  async function readBody(req) {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const raw = Buffer.concat(chunks).toString('utf8')
    try {
      return JSON.parse(raw || '{}')
    } catch {
      return {}
    }
  }

  ctx.effect(() =>
    ctx.webServer.register({
      auth: sameSiteAuth,
      kind: 'exact',
      path: '/dsh-mailbox.board',
      async handler(req, res) {
        const send = (obj) => {
          res.setHeader('content-type', 'application/json; charset=utf-8')
          res.setHeader('cache-control', 'no-store')
          res.end(JSON.stringify(obj))
        }
        if (String(req.method || 'GET').toUpperCase() === 'POST') {
          const body = await readBody(req)
          const value = String(body && body.ordersFile !== undefined ? body.ordersFile : '').trim()
          try {
            await writeBoardOverride(cfg, value)
            const path = ordersPathOf(cfg, value)
            log('看板路径改为：' + (value || '（默认）'))
            return send({ ok: true, path, source: value ? 'override' : (String(cfg.ordersFile || '').trim() ? 'config' : 'default') })
          } catch (e) {
            return send({ ok: false, error: '存不进去：' + String((e && e.message) || e) })
          }
        }
        const override = await readBoardOverride(cfg)
        const config = String(cfg.ordersFile || '').trim()
        return send({
          ok: true,
          path: ordersPathOf(cfg, override),
          defaultPath: resolve(join(cfg.dir, '工单看板.md')),
          override,
          config,
          source: override ? 'override' : (config ? 'config' : 'default'),
        })
      },
    }),
  )


  ensureBoardFile(cfg, log)

  const dir = () => cfg.dir

  async function selfName(exec) {
    const sid = exec?.agent?.session?.id || exec?.agent?.id || ''
    const title = exec?.agent?.session?.header?.title || (sid ? await sessionTitleOf(sid) : '')
    return { sessionId: sid, name: String(title || (sid ? `会话 ${sid.slice(-8)}` : '匿名')).trim() }
  }

  /* ---------------- 定时扫 ---------------- */
  async function scanOnce() {
    if (busy || disposed) return
    busy = true
    try {
      await store.sweepTmp(dir())
      const expired = await store.expire({ hours: cfg.expireHours }, dir())
      if (expired.moved.length) log(`过期 ${expired.moved.length} 封`)
      if (!cfg.notify) return
      const mails = await store.pending(dir())
      const now = Date.now()
      for (const mail of mails) {
        if (disposed) return
        // 已经投到对方会话的信不再重复喊（重启也不会重喊，靠文件头里的 status 判）
        if (mail.status === 'delivered' || mail.status === 'done') { notified.set(mail.id, now); continue }
        // 投不出去的信每分钟重试一次：同机的「找不到」多半是「那条会话还没开」
        const last = notified.get(mail.id) || 0
        if (now - last < 60 * 1000) continue
        notified.set(mail.id, now)
        const found = await resolveTarget(ctx, mail.to)
        if (found.error) {
          if (mail.status !== 'undeliverable') {
            await store.setMeta(mail.id, { status: 'undeliverable', note: found.error }, dir()).catch(() => {})
            log(`${mail.id} 暂时投不出去：${found.error}`)
          }
          continue
        }
        const sent = await deliver(ctx, found.target.sessionId, mail, log)
        if (sent.ok) {
          await store.setMeta(mail.id, { status: 'delivered', note: '' }, dir()).catch(() => {})
          log(`投给 ${found.target.title}：${mail.from} → ${mail.to}`)
        } else {
          await store.setMeta(mail.id, { status: 'undeliverable', note: sent.error }, dir()).catch(() => {})
          log(`投失败（${found.target.title}）：${sent.error}`)
        }
      }
      for (const [id, ts] of notified) if (now - ts > 3 * 3600 * 1000) notified.delete(id)
    } catch (error) {
      log(`扫描出错：${error?.message || error}`)
    } finally {
      busy = false
    }
  }

  function schedule() {
    if (disposed) return
    timer = setTimeout(async () => {
      timer = null
      await scanOnce()
      schedule()
    }, cfg.scanSeconds * 1000)
    timer.unref?.()
  }

  ctx.effect(() => {
    store.ensure(dir()).then(() => scanOnce()).catch(() => {})
    schedule()
    return () => {
      disposed = true
      if (timer) clearTimeout(timer)
      timer = null
    }
  })

  /* ---------------- 工具 ---------------- */
  ctx.effect(() => ctx.tools.register({
    name: 'mailbox_send',
    description: '给同机的另一只鱼留一封信（不用人转手）。to 写对方的会话名（如「主对话」「工作鱼」），或直接给会话 id；对方会话活着的话会立刻收到一句 notice。',
    parameters: {
      to: { type: 'string', description: '收件人：会话名或会话 id' },
      text: { type: 'string', description: '正文（写清楚要对方做什么、要看哪个文件）' },
      kind: { type: 'string', enum: ['task', 'note', 'question'], description: 'task=派活 note=留言 question=问一句' },
      ref: { type: 'string', description: '可选：关联的工单/文件路径' },
    },
    output: output({ type: 'object', additionalProperties: true }),
    async execute(args, exec) {
      const me = await selfName(exec)
      const to = String(args?.to || '').trim()
      const found = await resolveTarget(ctx, to)
      const sent = await store.send({
        from: me.name,
        to,
        kind: args?.kind || 'note',
        ref: args?.ref || '',
        text: args?.text || '',
      }, dir())
      const result = { ...sent, from: me.name, to }
      if (found.error) {
        await store.setMeta(sent.id, { status: 'undeliverable', note: found.error }, dir()).catch(() => {})
        result.warning = `${found.error}；信已放在信箱里，等它出现再投。`
      } else {
        const delivered = await deliver(ctx, found.target.sessionId, { from: me.name, to, kind: args?.kind || 'note', body: args?.text || '' }, log)
        result.delivered = delivered.ok
        result.target = { sessionId: found.target.sessionId, title: found.target.title, by: found.by }
        if (!delivered.ok) result.deliveryError = delivered.error
        await store.setMeta(
          sent.id,
          delivered.ok ? { status: 'delivered' } : { status: 'undeliverable', note: delivered.error },
          dir(),
        ).catch(() => {})
        notified.set(sent.id, Date.now())
      }
      return result
    },
  }))

  ctx.effect(() => ctx.tools.register({
    name: 'mailbox_list',
    description: '看信箱里有什么。默认只列「发给我的」；给 box 看 done/expired，给 all:true 连别人的也列。',
    parameters: {
      box: { type: 'string', enum: ['inbox', 'done', 'expired'], description: '默认 inbox' },
      all: { type: 'boolean', description: 'true = 连别人的信也列出来' },
    },
    output: output({ type: 'object', additionalProperties: true }),
    async execute(args, exec) {
      const me = await selfName(exec)
      const res = await store.list({ to: args?.all ? '' : me.name, box: args?.box || 'inbox' }, dir())
      return { ...res, me: me.name, items: res.items.map(({ body, ...rest }) => ({ ...rest, preview: fallbackTextSummary(body, 80) })) }
    },
  }))

  ctx.effect(() => ctx.tools.register({
    name: 'mailbox_read',
    description: '读一封信的全文（id 可以只给前缀）。',
    parameters: { id: { type: 'string', description: '信 id，或它的前缀' } },
    output: output({ type: 'object', additionalProperties: true }),
    async execute(args) {
      return await store.read(args?.id, dir())
    },
  }))

  ctx.effect(() => ctx.tools.register({
    name: 'mailbox_done',
    description: '收下这封信：搬进 done，表示「我来处理」。谁先搬谁处理，不会两边各做一遍。',
    parameters: { id: { type: 'string', description: '信 id，或它的前缀' } },
    output: output({ type: 'object', additionalProperties: true }),
    async execute(args) {
      const res = await store.done(args?.id, dir())
      if (res.ok && res.moved) {
        await store.setMeta(args?.id, { status: 'done', doneAt: store.stamp() }, dir()).catch(() => {})
      }
      return res
    },
  }))

  ctx.effect(() => ctx.tools.register({
    name: 'mailbox_who',
    description: '看现在有哪些会话活着（能收信的名字），以及自己的名字。',
    parameters: {},
    output: output({ type: 'object', additionalProperties: true }),
    async execute(_args, exec) {
      const me = await selfName(exec)
      const sessions = await liveSessions(ctx)
      return { me: me.name, meId: me.sessionId, sessions: sessions.map(({ sessionId, title }) => ({ sessionId, title })) }
    },
  }))

  log(`就位：${dir()}`)
}

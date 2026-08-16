// dsh-tts 主机端：注册 /dsh-tts/* HTTP 接口 + Edge-TTS 合成（Clash 隧道）
// 无任何外部包导入 —— 纯 Node API + 注入服务，规避模块实例与远程注册问题。

function hashText(s) {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return (h >>> 0).toString(16)
}

function extractText(message) {
  if (!message || !Array.isArray(message.content)) return ''
  let out = ''
  for (const b of message.content) {
    if (b && b.type === 'text' && typeof b.text === 'string') out += b.text + '\n'
  }
  return out.trim()
}

function cleanMarkdown(raw) {
  let s = String(raw == null ? '' : raw)
  s = s.replace(/```[\s\S]*?```/g, '，代码略。')
  s = s.replace(/`([^`]*)`/g, '$1')
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, '')
  s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  s = s.replace(/<[^>]+>/g, '')
  s = s.replace(/\$\$[\s\S]*?\$\$/g, '')
  s = s.replace(/\$[^$\n]+\$/g, '')
  s = s.replace(/^\s{0,3}#{1,6}\s*/gm, '')
  s = s.replace(/^\s*[-*+]\s+/gm, '')
  s = s.replace(/^\s*>\s?/gm, '')
  s = s.replace(/^\s*\d+[.)]\s+/gm, '')
  s = s.replace(/[*_~]{1,3}/g, '')
  s = s.replace(/\|/g, '，')
  s = s.replace(/https?:\/\/\S+/g, '')
  s = s.replace(/[ \t]+/g, ' ')
  s = s.replace(/\n{3,}/g, '\n\n')
  return s.trim()
}

function splitSentences(text) {
  const raw = text.split(/(?<=[。！？!？；;。])|\n+/).map((x) => x.trim()).filter(Boolean)
  const out = []
  let buf = ''
  for (const s of raw) {
    buf += s
    if (buf.length >= 15) { out.push(buf); buf = '' }
  }
  if (buf.trim()) out.push(buf.trim())
  if (!out.length) return [text]
  if (out.length > 1 && out[out.length - 1].length < 15 && out[out.length - 2].length < 40) {
    out[out.length - 2] = out[out.length - 2] + out.pop()
  }
  return out
}

const ttsScript = [
  "(async () => {",
  "  const PROXY_PORT = Number(process.argv[2]) || 7890",
  "  const net = require('net')",
  "  const tls = require('tls')",
  "  const crypto = require('crypto')",
  "  const readStdin = () => new Promise((resolve) => {",
  "    let data = ''",
  "    process.stdin.setEncoding('utf8')",
  "    process.stdin.on('data', (d) => { data += d })",
  "    process.stdin.on('end', () => resolve(data))",
  "    process.stdin.on('error', () => resolve(data))",
  "  })",
  "  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')",
  "  const text = (await readStdin()).trim()",
  "  if (!text) { console.error('empty text'); process.exit(2) }",
  "  const TRUSTED = '6A5AA1D4EAFF4E9FB37E23D68491D6F4'",
  "  const SEC_VERSION = '1-143.0.3650.75'",
  "  const HOST = 'speech.platform.bing.com'",
  "  const PATH = '/consumer/speech/synthesize/readaloud/edge/v1'",
  "  const ticks = BigInt(Math.floor(Date.now() / 1000) + 11644473600) * 10000000n",
  "  const rounded = ticks - (ticks % 3000000000n)",
  "  const secGec = crypto.createHash('sha256').update(rounded.toString() + TRUSTED, 'ascii').digest('hex').toUpperCase()",
  "  const ssml = \"<speak version='1.0' xml:lang='zh-CN'><voice name='zh-CN-XiaoxiaoNeural'><prosody rate='+10%'>\" + esc(text) + \"</prosody></voice></speak>\"",
  "  const tunnel = () => new Promise((resolve, reject) => {",
  "    const sock = net.connect({ host: '127.0.0.1', port: PROXY_PORT })",
  "    sock.setTimeout(8000)",
  "    let settled = false",
  "    sock.on('connect', () => sock.write('CONNECT ' + HOST + ':443 HTTP/1.1\\r\\nHost: ' + HOST + ':443\\r\\nProxy-Connection: Keep-Alive\\r\\n\\r\\n'))",
  "    let buf = ''",
  "    sock.on('data', (d) => {",
  "      buf += d.toString('latin1')",
  "      const idx = buf.indexOf('\\r\\n\\r\\n')",
  "      if (idx >= 0 && !settled) {",
  "        settled = true",
  "        sock.removeAllListeners('data')",
  "        sock.setTimeout(0)",
  "        const status = buf.slice(0, idx).split('\\r\\n')[0]",
  "        if (status.indexOf('200') >= 0) resolve(sock)",
  "        else { sock.destroy(); reject(new Error('proxy: ' + status)) }",
  "      }",
  "    })",
  "    sock.on('error', (e) => { if (!settled) { settled = true; reject(new Error('proxy socket: ' + e.message)) } })",
  "    sock.on('timeout', () => { if (!settled) { settled = true; sock.destroy(); reject(new Error('proxy timeout')) } })",
  "  })",
  "  let raw",
  "  try { raw = await tunnel() } catch (e) { console.error('tunnel failed: ' + e.message + ' (is Clash running on 127.0.0.1:7890?)'); process.exit(3) }",
  "  const s = await new Promise((resolve, reject) => {",
  "    const t = tls.connect({ socket: raw, servername: HOST }, () => resolve(t))",
  "    t.on('error', (e) => reject(e))",
  "  })",
  "  const wsKey = crypto.randomBytes(16).toString('base64')",
  "  const req = 'GET ' + PATH + '?TrustedClientToken=' + TRUSTED + '&Sec-MS-GEC=' + secGec + '&Sec-MS-GEC-Version=' + SEC_VERSION + '&ConnectionId=' + crypto.randomUUID() + ' HTTP/1.1\\r\\n' +",
  "    'Host: ' + HOST + '\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Key: ' + wsKey + '\\r\\nSec-WebSocket-Version: 13\\r\\n' +",
  "    'Pragma: no-cache\\r\\nCache-Control: no-cache\\r\\nOrigin: chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold\\r\\n' +",
  "    'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0\\r\\n\\r\\n'",
  "  s.write(req)",
  "  const sendText = (msg) => {",
  "    const payload = Buffer.from(msg, 'utf8')",
  "    const mask = crypto.randomBytes(4)",
  "    let header",
  "    if (payload.length < 126) { header = Buffer.from([0x81, 0x80 | payload.length]) }",
  "    else if (payload.length < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 0x80 | 126; header.writeUInt16BE(payload.length, 2) }",
  "    else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(payload.length), 2) }",
  "    const masked = Buffer.from(payload)",
  "    for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i % 4]",
  "    s.write(Buffer.concat([header, mask, masked]))",
  "  }",
  "  const chunks = []",
  "  await new Promise((resolve, reject) => {",
  "    let handshaken = false",
  "    let headerBuf = ''",
  "    let recvBuf = Buffer.alloc(0)",
  "    const timer = setTimeout(() => reject(new Error('timeout')), 25000)",
  "    const stamp = () => new Date().toString()",
  "    s.on('data', (d) => {",
  "      if (!handshaken) {",
  "        headerBuf += d.toString('latin1')",
  "        const idx = headerBuf.indexOf('\\r\\n\\r\\n')",
  "        if (idx >= 0) {",
  "          const head = headerBuf.slice(0, idx)",
  "          if (head.indexOf('101') < 0) { clearTimeout(timer); reject(new Error('handshake: ' + head.split('\\r\\n')[0])) ; return }",
  "          handshaken = true",
  "          const rest = Buffer.from(headerBuf.slice(idx + 4), 'latin1')",
  "          sendText('X-Timestamp:' + stamp() + '\\r\\nContent-Type:application/json; charset=utf-8\\r\\nPath:speech.config\\r\\n\\r\\n' + JSON.stringify({ context: { synthesis: { audio: { metadataoptions: { sentenceBoundaryEnabled: 'false', wordBoundaryEnabled: 'false' }, outputFormat: 'audio-24khz-48kbitrate-mono-mp3' } } } }))",
  "          sendText('X-RequestId:' + crypto.randomUUID() + '\\r\\nContent-Type:application/ssml+xml\\r\\nX-Timestamp:' + stamp() + '\\r\\nPath:ssml\\r\\n\\r\\n' + ssml)",
  "          if (rest.length > 0) recvBuf = Buffer.concat([recvBuf, rest])",
  "        }",
  "        return",
  "      }",
  "      recvBuf = Buffer.concat([recvBuf, d])",
  "      let again = true",
  "      while (again && recvBuf.length >= 2) {",
  "        again = false",
  "        const opcode = recvBuf[0] & 0x0f",
  "        const masked = (recvBuf[1] & 0x80) !== 0",
  "        let len = recvBuf[1] & 0x7f",
  "        let off = 2",
  "        if (len === 126) { if (recvBuf.length < 4) return; len = recvBuf.readUInt16BE(2); off = 4 }",
  "        else if (len === 127) { if (recvBuf.length < 10) return; len = Number(recvBuf.readBigUInt64BE(2)); off = 10 }",
  "        let mask = null",
  "        if (masked) { if (recvBuf.length < off + 4) return; mask = recvBuf.slice(off, off + 4); off += 4 }",
  "        if (recvBuf.length < off + len) return",
  "        let payload = Buffer.from(recvBuf.slice(off, off + len))",
  "        if (masked) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4]",
  "        recvBuf = recvBuf.slice(off + len)",
  "        again = true",
  "        if (opcode === 8) { clearTimeout(timer); resolve() ; return }",
  "        if (opcode === 9) { const m2 = crypto.randomBytes(4); const p = Buffer.from(payload); for (let i = 0; i < p.length; i++) p[i] ^= m2[i % 4]; s.write(Buffer.concat([Buffer.from([0x8a, 0x80 | p.length]), m2, p])); continue }",
  "        if (opcode === 10) continue",
  "        if (opcode === 1) {",
  "          if (payload.toString('utf8').indexOf('Path:turn.end') >= 0) { clearTimeout(timer); resolve() }",
  "          continue",
  "        }",
  "        if (opcode === 2 && payload.length >= 2) {",
  "          const hl = (payload[0] << 8) | payload[1]",
  "          const hd = payload.slice(2, 2 + hl).toString('utf8')",
  "          const body = payload.slice(2 + hl)",
  "          if (hd.indexOf('Path:audio') >= 0 && body.length > 0) chunks.push(body)",
  "        }",
  "      }",
  "    })",
  "    s.on('error', (e) => { clearTimeout(timer); reject(e) })",
  "  })",
  "  if (chunks.length === 0) { console.error('NO_AUDIO'); process.exit(2) }",
  "  process.stdout.write(Buffer.concat(chunks).toString('base64'))",
  "  s.destroy()",
  "})().catch((e) => { console.error('edge-tts failed: ' + (e && e.message ? e.message : e)); process.exit(1) })",
].join('\n')

export default {
  inject: ['webServer', 'subprocess', 'sessionQuery', 'timer', 'sandboxPolicy'],
  apply(ctx, config) {
    const textMap = new Map()
    const audioCache = new Map()
    const inflight = new Map()
    const proxyPort = Number((config && config.proxyPort) || 7890)

    function readBody(req) {
      return new Promise((resolve) => {
        let data = ''
        req.on('data', (c) => { data += c })
        req.on('end', () => resolve(data))
        req.on('error', () => resolve(data))
      })
    }

    function sendJson(res, status, obj) {
      try {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify(obj))
      } catch (e) { /* response already closed */ }
    }

    async function doSynthesize(key, text) {
      const parts = []
      let errText = ''
      let cwd = 'C:/'
      try {
        const sp = ctx.sandboxPolicy
        if (sp && typeof sp.workspaceRoot === 'string') cwd = sp.workspaceRoot
      } catch (e) { /* keep C:/ */ }
      let handle
      try {
        handle = ctx.subprocess.spawn({
          argv: ['node', '-e', ttsScript, String(proxyPort)],
          cwd,
          stdio: { stdin: { data: text }, stdout: 'pipe', stderr: { maxBytes: 16384 } },
          graceMs: 15000,
        })
      } catch (e) {
        return { ok: false, error: 'spawn failed: ' + (e && e.message ? e.message : e) }
      }
      if (handle.stdout) handle.stdout.on('data', (chunk) => {
        parts.push(typeof chunk === 'string' ? chunk : chunk.toString('utf8'))
      })
      let timedOut = false
      let timerOff = null
      try {
        timerOff = ctx.timer.timeout(() => { timedOut = true; try { handle.terminate() } catch (e) {} }, 30000)
      } catch (e) { /* no timer */ }
      let outcome
      try {
        outcome = await handle.done
      } catch (e) {
        if (timerOff) timerOff()
        return { ok: false, error: 'process failed: ' + (e && e.message ? e.message : e) }
      }
      if (timerOff) timerOff()
      if (handle.collected && handle.collected.stderr) {
        const r = handle.collected.stderr.readFrom(0)
        if (r && r.text) errText = r.text.trim()
      }
      if (timedOut) return { ok: false, error: 'synthesis timeout' }
      if (!outcome || outcome.exitCode !== 0) return { ok: false, error: 'tts exit ' + (outcome && outcome.exitCode) + ' | ' + errText.slice(0, 400) }
      const b64 = parts.join('')
      if (!b64) return { ok: false, error: 'no audio output | ' + errText.slice(0, 400) }
      audioCache.set(key, b64)
      return { ok: true, b64 }
    }

    async function synthesize(text) {
      const key = hashText(text)
      if (audioCache.has(key)) return { ok: true, b64: audioCache.get(key) }
      if (inflight.has(key)) return inflight.get(key)
      const p = doSynthesize(key, text)
      inflight.set(key, p)
      try {
        return await p
      } finally {
        inflight.delete(key)
      }
    }

    async function handleTts(req, res) {
      try {
        const body = await readBody(req)
        let args = {}
        try { args = JSON.parse(body || '{}') } catch (e) {}
        const text = args && typeof args.text === 'string' ? cleanMarkdown(args.text) : ''
        if (!text) return sendJson(res, 400, { ok: false, error: 'empty text' })
        const r = await synthesize(text)
        sendJson(res, 200, r)
      } catch (e) {
        sendJson(res, 500, { ok: false, error: String(e && e.message ? e.message : e) })
      }
    }

    async function handleGetSentences(req, res) {
      try {
        const body = await readBody(req)
        let args = {}
        try { args = JSON.parse(body || '{}') } catch (e) {}
        const mid = args && args.messageId
        const sid = args && args.sessionId
        if (!mid) return sendJson(res, 400, { ok: false, error: 'no messageId' })
        let text = ''
        const m = sid ? textMap.get(sid) : undefined
        if (m && m.has(mid)) text = m.get(mid)
        if (!text && sid && ctx.sessionQuery) {
          try {
            const snap = await ctx.sessionQuery.readSession(sid)
            const events = snap && Array.isArray(snap.events) ? snap.events : []
            const mm = m || new Map()
            textMap.set(sid, mm)
            for (const ev of events) {
              if (ev && ev.type === 'assistant/message' && ev.data && ev.data.message) {
                const t = extractText(ev.data.message)
                if (t) {
                  mm.set(ev.data.message.id, t)
                  if (ev.data.message.id === mid) text = t
                }
              }
            }
          } catch (e) {
            return sendJson(res, 500, { ok: false, error: 'session read failed: ' + (e && e.message ? e.message : e) })
          }
        }
        if (!text) return sendJson(res, 404, { ok: false, error: 'text not found' })
        const clean = cleanMarkdown(text)
        if (!clean) return sendJson(res, 404, { ok: false, error: 'empty after cleaning' })
        sendJson(res, 200, { ok: true, sentences: splitSentences(clean) })
      } catch (e) {
        sendJson(res, 500, { ok: false, error: String(e && e.message ? e.message : e) })
      }
    }

    const offTts = ctx.webServer.register({ kind: 'exact', path: '/dsh-tts/tts', handler: handleTts })
    const offGet = ctx.webServer.register({ kind: 'exact', path: '/dsh-tts/getSentences', handler: handleGetSentences })
    const offHealth = ctx.webServer.register({
      kind: 'exact',
      path: '/dsh-tts/health',
      handler: (req, res) => sendJson(res, 200, { ok: true, cache: audioCache.size, texts: textMap.size }),
    })

    // 机会主义预合成：若会话事件能到达本上下文，则为所有会话缓存正文并预合成首句
    const offEvent = ctx.on('session/event', (session, event) => {
      try {
        if (!event || event.type !== 'assistant/message' || !event.data || !event.data.message) return
        const t = extractText(event.data.message)
        const sid = session && session.id
        if (!t || !sid) return
        let m = textMap.get(sid)
        if (!m) { m = new Map(); textMap.set(sid, m) }
        m.set(event.data.message.id, t)
        const sents = splitSentences(cleanMarkdown(t))
        if (sents.length) synthesize(sents[0]).catch(() => {})
      } catch (e) { /* ignore */ }
    })

    ctx.effect(() => () => {
      offTts()
      offGet()
      offHealth()
      offEvent()
    })
  },
}

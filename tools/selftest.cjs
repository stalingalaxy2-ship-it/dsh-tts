// dsh-tts 独立自检：脱离 Harness 直接验证 Edge-TTS 合成链路。
// 用法：node tools/selftest.cjs [代理端口=7890] [文本="你好，这是 dsh-tts 自检。"]
// 成功时在当前目录生成 edge-tts-selftest.mp3 并打印 OK bytes=N。
const net = require('net')
const tls = require('tls')
const crypto = require('crypto')
const fs = require('fs')

const PROXY_PORT = Number(process.argv[2]) || 7890
const TEXT = process.argv[3] || '你好，这是 dsh-tts 自检。'
const TRUSTED = '6A5AA1D4EAFF4E9FB37E23D68491D6F4'
const SEC_VERSION = '1-143.0.3650.75'
const HOST = 'speech.platform.bing.com'
const PATH = '/consumer/speech/synthesize/readaloud/edge/v1'

function generateSecMsGecToken() {
  const WINDOWS_FILE_TIME_EPOCH = BigInt('11644473600')
  const ticks = BigInt(Math.floor(Date.now() / 1000) + Number(WINDOWS_FILE_TIME_EPOCH)) * BigInt('10000000')
  const rounded = ticks - (ticks % BigInt('3000000000'))
  return crypto.createHash('sha256').update(rounded.toString() + TRUSTED, 'ascii').digest('hex').toUpperCase()
}

function connectTunnel(targetHost, targetPort) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: '127.0.0.1', port: PROXY_PORT })
    sock.setTimeout(8000)
    let settled = false
    sock.on('connect', () => {
      sock.write('CONNECT ' + targetHost + ':' + targetPort + ' HTTP/1.1\r\nHost: ' + targetHost + ':' + targetPort + '\r\nProxy-Connection: Keep-Alive\r\n\r\n')
    })
    let buf = ''
    sock.on('data', (d) => {
      buf += d.toString('latin1')
      const idx = buf.indexOf('\r\n\r\n')
      if (idx >= 0 && !settled) {
        settled = true
        sock.removeAllListeners('data')
        sock.setTimeout(0)
        const status = buf.slice(0, idx).split('\r\n')[0]
        if (status.indexOf('200') >= 0) resolve(sock)
        else { sock.destroy(); reject(new Error('proxy connect failed: ' + status)) }
      }
    })
    sock.on('error', (e) => { if (!settled) { settled = true; reject(new Error('proxy socket error: ' + e.message)) } })
    sock.on('timeout', () => { if (!settled) { settled = true; sock.destroy(); reject(new Error('proxy timeout')) } })
  })
}

function wsFrameSend(sock, text) {
  const payload = Buffer.from(text, 'utf8')
  const mask = crypto.randomBytes(4)
  let header
  if (payload.length < 126) { header = Buffer.alloc(2); header[0] = 0x81; header[1] = 0x80 | payload.length }
  else if (payload.length < 65536) { header = Buffer.alloc(4); header[0] = 0x81; header[1] = 0x80 | 126; header.writeUInt16BE(payload.length, 2) }
  else { header = Buffer.alloc(10); header[0] = 0x81; header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(payload.length), 2) }
  const masked = Buffer.from(payload)
  for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i % 4]
  sock.write(Buffer.concat([header, mask, masked]))
}

async function main() {
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const ssml = "<speak version='1.0' xml:lang='zh-CN'><voice name='zh-CN-XiaoxiaoNeural'><prosody rate='+10%'>" + esc(TEXT) + "</prosody></voice></speak>"

  console.log('step1 通过代理 ' + PROXY_PORT + ' 建立隧道 ...')
  const raw = await connectTunnel(HOST, 443)
  console.log('step1 隧道 OK')

  const s = await new Promise((resolve, reject) => {
    const t = tls.connect({ socket: raw, servername: HOST }, () => resolve(t))
    t.on('error', reject)
  })
  console.log('step2 TLS OK')

  const key = crypto.randomBytes(16).toString('base64')
  const req = 'GET ' + PATH + '?TrustedClientToken=' + TRUSTED + '&Sec-MS-GEC=' + generateSecMsGecToken() + '&Sec-MS-GEC-Version=' + SEC_VERSION + '&ConnectionId=' + crypto.randomUUID() + ' HTTP/1.1\r\n' +
    'Host: ' + HOST + '\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ' + key + '\r\nSec-WebSocket-Version: 13\r\n' +
    'Pragma: no-cache\r\nCache-Control: no-cache\r\nOrigin: chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold\r\n' +
    'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0\r\n\r\n'
  s.write(req)

  const chunks = []
  let handshaken = false
  let headerBuf = ''
  let recvBuf = Buffer.alloc(0)
  let done = false

  s.on('data', (d) => {
    if (!handshaken) {
      headerBuf += d.toString('latin1')
      const idx = headerBuf.indexOf('\r\n\r\n')
      if (idx >= 0) {
        const head = headerBuf.slice(0, idx)
        if (head.indexOf('101') < 0) { console.error('握手失败: ' + head.split('\r\n')[0]); process.exit(3) }
        handshaken = true
        console.log('step3 WebSocket 握手 101 OK')
        const rest = Buffer.from(headerBuf.slice(idx + 4), 'latin1')
        const stamp = () => new Date().toString()
        wsFrameSend(s, 'X-Timestamp:' + stamp() + '\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n' + JSON.stringify({ context: { synthesis: { audio: { metadataoptions: { sentenceBoundaryEnabled: 'false', wordBoundaryEnabled: 'false' }, outputFormat: 'audio-24khz-48kbitrate-mono-mp3' } } } }))
        wsFrameSend(s, 'X-RequestId:' + crypto.randomUUID() + '\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:' + stamp() + '\r\nPath:ssml\r\n\r\n' + ssml)
        if (rest.length > 0) recvBuf = Buffer.concat([recvBuf, rest])
      }
      return
    }
    recvBuf = Buffer.concat([recvBuf, d])
    let again = true
    while (again && !done && recvBuf.length >= 2) {
      again = false
      const opcode = recvBuf[0] & 0x0f
      const masked = (recvBuf[1] & 0x80) !== 0
      let len = recvBuf[1] & 0x7f
      let off = 2
      if (len === 126) { if (recvBuf.length < 4) return; len = recvBuf.readUInt16BE(2); off = 4 }
      else if (len === 127) { if (recvBuf.length < 10) return; len = Number(recvBuf.readBigUInt64BE(2)); off = 10 }
      let mask = null
      if (masked) { if (recvBuf.length < off + 4) return; mask = recvBuf.slice(off, off + 4); off += 4 }
      if (recvBuf.length < off + len) return
      let payload = Buffer.from(recvBuf.slice(off, off + len))
      if (masked) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4]
      recvBuf = recvBuf.slice(off + len)
      again = true
      if (opcode === 8) { done = true; return }
      if (opcode === 9) { const m2 = crypto.randomBytes(4); const p = Buffer.from(payload); for (let i = 0; i < p.length; i++) p[i] ^= m2[i % 4]; s.write(Buffer.concat([Buffer.from([0x8a, 0x80 | p.length]), m2, p])); continue }
      if (opcode === 10) continue
      if (opcode === 1) {
        if (payload.toString('utf8').indexOf('Path:turn.end') >= 0) done = true
        continue
      }
      if (opcode === 2 && payload.length >= 2) {
        const hl = (payload[0] << 8) | payload[1]
        const hd = payload.slice(2, 2 + hl).toString('utf8')
        const body = payload.slice(2 + hl)
        if (hd.indexOf('Path:audio') >= 0 && body.length > 0) chunks.push(body)
      }
    }
  })
  s.on('error', (e) => { console.error('socket 错误: ' + e.message); process.exit(4) })

  const t0 = Date.now()
  while (!done && Date.now() - t0 < 25000) await new Promise((r) => setTimeout(r, 200))

  if (chunks.length === 0) { console.error('未收到音频'); process.exit(2) }
  const mp3 = Buffer.concat(chunks)
  fs.writeFileSync(require('path').join(__dirname, '..', 'edge-tts-selftest.mp3'), mp3)
  console.log('OK bytes=' + mp3.length + '（已生成 edge-tts-selftest.mp3）')
  s.destroy()
}

main().catch((e) => { console.error('FAIL ' + (e && e.message)); process.exit(1) })

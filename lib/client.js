window.__ModuleLoader__.load({
  id: 'dsh-tts',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })
    var React = require('react')

    // ------------------------- 样式 -------------------------
    var CSS =
      '.dsh-tts-host { display: inline-block; line-height: 0; vertical-align: middle; }' +
      '.dsh-tts-btn { display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border: none; border-radius: 999px; background: transparent; color: #81858c; cursor: pointer; flex: none; }' +
      '.dsh-tts-btn:hover { color: #1f2329; background: rgba(0,0,0,0.06); }' +
      '.dsh-tts-btn-playing { color: #1a73e8; }' +
      '.dsh-tts-btn-playing svg { animation: dsh-tts-pulse 1.1s ease-in-out infinite; }' +
      '@keyframes dsh-tts-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }' +
      '.dsh-tts-spin { width: 12px; height: 12px; border: 2px solid currentColor; border-top-color: transparent; border-radius: 50%; animation: dsh-tts-rotate 0.8s linear infinite; }' +
      '@keyframes dsh-tts-rotate { to { transform: rotate(360deg); } }' +
      '.dsh-tts-err { display: block; max-width: 260px; font-size: 11px; color: #c0392b; line-height: 1.3; margin-top: 2px; word-break: break-all; }' +
      '.dsh-tts-toggle { display: inline-flex; align-items: center; gap: 4px; background: none; border: 1px solid transparent; cursor: pointer; font-size: 12px; line-height: 1; padding: 4px 8px; border-radius: 999px; color: #81858c; }' +
      '.dsh-tts-toggle:hover { background: rgba(0,0,0,0.06); }' +
      '.dsh-tts-toggle-on { color: #1a73e8; background: rgba(26,115,232,0.1); border-color: rgba(26,115,232,0.25); }'

    var LS_KEY = 'dsh-tts-autoRead'

    // ------------------------- HTTP 调用 -------------------------
    async function apiPost(path, obj) {
      var r = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(obj || {}),
      })
      return r.json()
    }

    // ------------------------- 全局状态 -------------------------
    var store = {
      statuses: new Map(),
      errors: new Map(),
      autoRead: false,
      current: null,
      playGen: 0,
      seenLast: new Map(),
      listeners: [],
    }
    var notify = function () { for (var i = 0; i < store.listeners.length; i++) store.listeners[i]() }
    var setStatus = function (mid, s) { store.statuses.set(mid, s); notify() }
    var getStatus = function (mid) { return store.statuses.get(mid) || 'idle' }
    var setError = function (mid, msg) { store.errors.set(mid, msg); notify() }
    var clearError = function (mid) { store.errors.delete(mid); notify() }
    var dataUrl = function (b64) { return 'data:audio/mpeg;base64,' + b64 }
    var stopAll = function () {
      if (!store.current) return
      setStatus(store.current.messageId, 'idle')
      store.current = null
      store.playGen++
      notify()
    }

    function unlockAndPlay(el) {
      var p = el.play()
      if (p && typeof p.catch === 'function') {
        p.catch(function (err) {
          el.muted = true
          var p2 = el.play()
          if (p2 && typeof p2.then === 'function') {
            p2.then(function () { el.muted = false }).catch(function () {})
          }
        })
      }
    }

    // ------------------------- 播放队列 -------------------------
    async function fetchB64(gen, text) {
      var r = await apiPost('/dsh-tts/tts', { text: text })
      if (gen !== store.playGen) return null
      return r && r.ok === true && typeof r.b64 === 'string' && r.b64 ? r.b64 : null
    }

    function prefetch(gen, i) {
      var c = store.current
      if (!c || c.gen !== gen || i >= c.sentences.length || c.b64s[i]) return
      fetchB64(gen, c.sentences[i]).then(function (b) {
        if (b && store.current && store.current.gen === gen) store.current.b64s[i] = b
      })
    }

    async function startQueue(messageId, sessionId) {
      if (!messageId) return
      clearError(messageId)
      if (store.current && store.current.messageId === messageId && getStatus(messageId) === 'playing') {
        stopAll()
        return
      }
      stopAll()
      var gen = ++store.playGen
      store.current = { messageId: messageId, sentences: [], idx: 0, b64s: {}, gen: gen, audioSrc: '', _adv: -1 }
      setStatus(messageId, 'synth')
      var sres = await apiPost('/dsh-tts/getSentences', { messageId: messageId, sessionId: sessionId })
      if (gen !== store.playGen) return
      if (!sres || sres.ok !== true || !Array.isArray(sres.sentences) || sres.sentences.length === 0) {
        if (store.current && store.current.gen === gen) store.current = null
        setStatus(messageId, 'idle')
        setError(messageId, '取文本失败：' + (sres && sres.error ? sres.error : '未知'))
        return
      }
      store.current.sentences = sres.sentences
      var first = await fetchB64(gen, sres.sentences[0])
      if (gen !== store.playGen) return
      if (!first) {
        if (store.current && store.current.gen === gen) store.current = null
        setStatus(messageId, 'idle')
        setError(messageId, '合成失败')
        return
      }
      store.current.b64s[0] = first
      store.current.audioSrc = dataUrl(first)
      setStatus(messageId, 'playing')
      notify()
      prefetch(gen, 1)
      prefetch(gen, 2)
    }

    async function advance(gen) {
      var c = store.current
      if (!c || c.gen !== gen) return
      if (c._adv === c.idx) return
      c._adv = c.idx
      c.idx++
      if (c.idx >= c.sentences.length) {
        setStatus(c.messageId, 'idle')
        store.current = null
        store.playGen++
        notify()
        return
      }
      var b = c.b64s[c.idx]
      if (!b) {
        b = await fetchB64(gen, c.sentences[c.idx])
        if (gen !== store.playGen) return
        if (!b) {
          setStatus(c.messageId, 'idle')
          setError(c.messageId, '合成失败（第' + (c.idx + 1) + '句）')
          store.current = null
          store.playGen++
          notify()
          return
        }
      }
      c.audioSrc = dataUrl(b)
      notify()
      prefetch(gen, c.idx + 1)
      prefetch(gen, c.idx + 2)
    }

    // ------------------------- 图标 -------------------------
    function SpeakerIcon(size) {
      return React.createElement('svg', { width: size || 14, height: size || 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        React.createElement('polygon', { points: '7.33 3.33 4 6 1.33 6 1.33 10 4 10 7.33 12.67 7.33 3.33', fill: 'currentColor', stroke: 'none' }),
        React.createElement('path', { d: 'M10.36 5.64a3.33 3.33 0 0 1 0 4.71', stroke: 'currentColor', strokeWidth: 1.33, strokeLinecap: 'round', fill: 'none' }),
        React.createElement('path', { d: 'M12.71 3.29a6.67 6.67 0 0 1 0 9.43', stroke: 'currentColor', strokeWidth: 1.33, strokeLinecap: 'round', fill: 'none' })
      )
    }

    // ------------------------- 组件 -------------------------
    function Speaker(props) {
      var tickState = React.useState(0)
      var setTick = tickState[1]
      React.useEffect(function () {
        var fn = function () { setTick(function (x) { return x + 1 }) }
        store.listeners.push(fn)
        return function () {
          var i = store.listeners.indexOf(fn)
          if (i >= 0) store.listeners.splice(i, 1)
        }
      }, [])
      var mid = props.messageId
      var status = getStatus(mid)
      var c = store.current
      var isPlaying = status === 'playing' && c && c.messageId === mid
      var errMsg = store.errors.get(mid) || ''
      var label = status === 'synth' ? '语音合成中' : isPlaying ? '正在朗读（点击停止）' : errMsg ? '朗读失败（点击重试）：' + errMsg : '朗读本条回复'
      return React.createElement(
        'span',
        { className: 'dsh-tts-host' },
        React.createElement(
          'button',
          {
            type: 'button',
            className: 'dsh-tts-btn' + (isPlaying ? ' dsh-tts-btn-playing' : ''),
            onClick: function () { startQueue(mid, props.sessionId) },
            'aria-label': label,
            title: label,
          },
          status === 'synth' ? React.createElement('span', { className: 'dsh-tts-spin' }) : SpeakerIcon(14)
        ),
        isPlaying && c
          ? React.createElement('audio', {
              key: mid + ':' + c.idx,
              src: c.audioSrc,
              autoPlay: true,
              ref: function (el) {
                if (!el) return
                if (el.dataset && el.dataset.started === '1') return
                if (el.dataset) el.dataset.started = '1'
                unlockAndPlay(el)
              },
              onEnded: function () { advance(c.gen) },
              onError: function () { advance(c.gen) },
            })
          : null,
        errMsg ? React.createElement('span', { className: 'dsh-tts-err' }, errMsg) : null
      )
    }

    function AutoReadToggle(props) {
      var tickState = React.useState(0)
      var setTick = tickState[1]
      React.useEffect(function () {
        var fn = function () { setTick(function (x) { return x + 1 }) }
        store.listeners.push(fn)
        return function () {
          var i = store.listeners.indexOf(fn)
          if (i >= 0) store.listeners.splice(i, 1)
        }
      }, [])
      var on = !!store.autoRead
      var label = on ? '自动朗读已开启（点击关闭并停声）' : '自动朗读已关闭（点击开启）'
      var sid = props.sessionId
      var snap = props.session
      var running = !!(snap && snap.running)
      var lastId = null
      if (on && snap && Array.isArray(snap.nodes)) {
        var nodes = snap.nodes
        for (var i = nodes.length - 1; i >= 0 && i >= nodes.length - 30; i--) {
          var n = nodes[i]
          if (n && n.kind === 'assistant' && n.messageId) { lastId = n.messageId; break }
        }
      }
      React.useEffect(function () {
        if (running && store.current) stopAll()
      }, [running])
      React.useEffect(function () {
        var prev = store.seenLast.get(sid)
        store.seenLast.set(sid, lastId)
        if (prev === undefined || prev === lastId || !lastId) return
        if (store.autoRead) startQueue(lastId, sid)
      }, [sid, lastId])
      return React.createElement(
        'button',
        {
          type: 'button',
          className: 'dsh-tts-toggle' + (on ? ' dsh-tts-toggle-on' : ''),
          title: label,
          'aria-label': label,
          onClick: function () {
            var next = !on
            store.autoRead = next
            try { localStorage.setItem(LS_KEY, next ? '1' : '0') } catch (e) {}
            if (!next) stopAll()
            notify()
          },
        },
        SpeakerIcon(12),
        on ? '自动朗读' : '手动朗读'
      )
    }

    // ------------------------- 插件主体 -------------------------
    var inject = ['slots']

    function apply(ctx) {
      try { store.autoRead = localStorage.getItem(LS_KEY) === '1' } catch (e) { store.autoRead = false }

      var styleEl = document.createElement('style')
      styleEl.textContent = CSS
      document.head.appendChild(styleEl)
      ctx.effect(function () {
        return function () {
          if (styleEl.parentNode) styleEl.parentNode.removeChild(styleEl)
        }
      })

      ctx.slots.inject('conversation.chat.assistant-actions', function () {
        var dispose = ctx.slots.register(
          { name: 'conversation.chat.assistant-actions', id: 'tts-speaker', order: 20, inject: function (sessionId) { return { sessionId: sessionId } } },
          Speaker
        )
        return function () { dispose() }
      })

      ctx.slots.inject('conversation.input.left', function () {
        var dispose = ctx.slots.register(
          { name: 'conversation.input.left', id: 'tts-autoread', order: 0, inject: function (sessionId) { return { sessionId: sessionId } } },
          AutoReadToggle
        )
        return function () { dispose() }
      })
    }

    exports.apply = apply
    exports.inject = inject
    return module.exports
  },
})

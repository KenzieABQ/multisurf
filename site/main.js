// The landing page's small demos: each one plays a few seconds of the app on a loop
// while it's on screen. With reduced motion they show a still, finished state.

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const $ = (root, name) => root.querySelector(`[data-el="${name}"]`)
const SPIN = '<svg class="spin-ic spin"><use href="#i-spin"/></svg>'

async function press(el) {
  el.classList.add('press')
  await sleep(140)
  el.classList.remove('press')
}

async function type(el, text, speed = 60) {
  for (const ch of text) {
    el.textContent += ch
    await sleep(speed + Math.random() * 40)
  }
}

/** Runs `scene` over and over while `stage` is visible. */
function play(stage, scene, still) {
  if (reduced) return still?.()
  let visible = false
  let running = false
  const loop = async () => {
    running = true
    while (visible) await scene()
    running = false
  }
  new IntersectionObserver(([e]) => {
    visible = e.isIntersecting
    if (visible && !running) loop()
  }, { threshold: 0.3 }).observe(stage)
}

const demos = {
  create(s) {
    const types = [...s.querySelectorAll('.type')]
    const btn = $(s, 'create'), step = $(s, 'step'), pct = $(s, 'pct'), bar = $(s, 'bar'), ready = $(s, 'ready')
    const pick = (i) => types.forEach((t, j) => t.classList.toggle('on', i === j))
    const reset = () => {
      pick(-1)
      bar.style.width = '0%'
      step.textContent = 'Ready'
      pct.textContent = ''
      ready.classList.remove('show')
    }
    const still = () => {
      pick(1)
      bar.style.width = '100%'
      step.textContent = 'Paper 26.3 is ready'
      ready.classList.add('show')
    }
    play(s, async () => {
      reset()
      await sleep(600)
      for (const i of [0, 1, 2, 3, 4, 1]) {
        pick(i)
        await sleep(420)
      }
      await sleep(500)
      await press(btn)
      const phases = [['Downloading Java', 0, 45], ['Downloading Paper 26.3', 45, 85], ['Starting', 85, 100]]
      for (const [label, from, to] of phases) {
        step.textContent = label
        for (let p = from; p <= to; p += 5) {
          bar.style.width = `${p}%`
          pct.textContent = `${p}%`
          await sleep(110)
        }
      }
      step.textContent = 'Paper 26.3 is ready'
      pct.textContent = ''
      ready.classList.add('show')
      await sleep(3200)
    }, still)
  },

  join(s) {
    const row = $(s, 'row'), cp = $(s, 'cp'), invite = $(s, 'invite'), bubble = $(s, 'bubble')
    const copyIcon = cp.innerHTML
    play(s, async () => {
      cp.innerHTML = copyIcon
      cp.classList.remove('done')
      await sleep(800)
      row.classList.add('hover')
      await sleep(700)
      cp.innerHTML = '<svg><use href="#i-check"/></svg>'
      cp.classList.add('done')
      await sleep(900)
      row.classList.remove('hover')
      await sleep(500)
      await press(invite)
      invite.lastChild.textContent = 'Invite copied'
      await sleep(400)
      bubble.classList.add('show')
      await sleep(3000)
      bubble.classList.remove('show')
      invite.lastChild.textContent = 'Copy invite'
      await sleep(900)
    }, () => bubble.classList.add('show'))
  },

  mods(s) {
    const q = $(s, 'q'), action = $(s, 'action'), panel = s.querySelector('.mods')
    const button = (label) => `<button class="btn sm" tabindex="-1">${label}</button>`
    const installed = '<span class="ok"><svg><use href="#i-check"/></svg>Installed</span>'
    play(s, async () => {
      q.textContent = ''
      action.innerHTML = button('Install')
      panel.classList.add('searching')
      await sleep(700)
      await type(q, 'essentials', 75)
      await sleep(250)
      panel.classList.remove('searching')
      await sleep(1100)
      await press(action.firstElementChild)
      action.innerHTML = button(`${SPIN}Installing`)
      await sleep(1500)
      action.innerHTML = installed
      await sleep(2600)
    }, () => {
      q.textContent = 'essentials'
      action.innerHTML = installed
    })
  },

  console(s) {
    const input = $(s, 'input'), hint = $(s, 'hint'), suggest = $(s, 'suggest'), send = $(s, 'send'), log = $(s, 'log')
    const show = (items) => {
      suggest.innerHTML = items.map((t, i) => `<div class="${i === 0 ? 'on' : ''}">${t}</div>`).join('')
      suggest.classList.toggle('show', items.length > 0)
    }
    play(s, async () => {
      input.textContent = ''
      hint.textContent = ''
      show([])
      send.classList.remove('on')
      log.querySelectorAll('.new').forEach((n) => n.remove())
      await sleep(900)
      await type(input, 'game', 80)
      show(['gamemode', 'gamerule'])
      await type(input, 'm', 80)
      show(['gamemode'])
      send.classList.add('on')
      await sleep(500)
      input.textContent = 'gamemode '
      show(['adventure', 'creative', 'spectator', 'survival'].sort((a, b) => (a === 'creative' ? -1 : b === 'creative' ? 1 : 0)))
      await sleep(500)
      await type(input, 'cr', 110)
      show(['creative'])
      await sleep(450)
      input.textContent = 'gamemode creative '
      show(['Alex', 'Sam', 'riley_builds'])
      hint.textContent = '<player>'
      await sleep(700)
      hint.textContent = ''
      await type(input, 'A', 100)
      show(['Alex'])
      await sleep(450)
      input.textContent = 'gamemode creative Alex'
      show([])
      await sleep(600)
      await press(send)
      const cmd = document.createElement('div')
      cmd.className = 'new'
      cmd.innerHTML = '<span class="p">&gt;</span> <span style="color:#e6e6e6">gamemode creative Alex</span>'
      log.append(cmd)
      input.textContent = ''
      send.classList.remove('on')
      await sleep(350)
      const out = document.createElement('div')
      out.className = 'new'
      out.innerHTML = '<span class="d">[19:42:07</span> <span class="c">INFO</span><span class="d">]:</span> Set <span class="b">Alex</span>\'s game mode to <span class="g">Creative Mode</span>'
      log.append(out)
      await sleep(3200)
    })
  },

  settings(s) {
    const seg = $(s, 'seg'), pvp = $(s, 'pvp'), slider = $(s, 'slider'), val = $(s, 'val'), keep = $(s, 'keep'), live = $(s, 'live')
    const setView = (chunks) => {
      slider.style.setProperty('--v', String((chunks - 2) / 30))
      val.textContent = `${chunks} chunks`
    }
    play(s, async () => {
      seg.style.setProperty('--i', '2')
      pvp.classList.add('on')
      keep.classList.remove('on')
      setView(10)
      live.classList.remove('show')
      await sleep(900)
      seg.style.setProperty('--i', '3')
      await sleep(900)
      pvp.classList.remove('on')
      await sleep(800)
      for (let c = 10; c <= 16; c++) {
        setView(c)
        await sleep(90)
      }
      await sleep(600)
      keep.classList.add('on')
      await sleep(400)
      live.classList.add('show')
      await sleep(2800)
    }, () => {
      seg.style.setProperty('--i', '3')
      keep.classList.add('on')
      live.classList.add('show')
    })
  },

  backups(s) {
    const now = $(s, 'now'), row = $(s, 'new'), name = $(s, 'name'), bar = $(s, 'bar'), size = $(s, 'size')
    const finished = () => {
      name.innerHTML = 'Manual<small>Just now</small>'
      bar.parentElement.style.display = 'none'
      size.textContent = '85 MB'
      row.classList.add('show', 'done')
    }
    play(s, async () => {
      row.classList.remove('show', 'done')
      name.textContent = 'Backing up…'
      bar.parentElement.style.display = ''
      bar.style.width = '0%'
      size.textContent = ''
      now.innerHTML = 'Back up now'
      await sleep(1000)
      await press(now)
      now.innerHTML = `${SPIN}Backing up`
      row.classList.add('show')
      await sleep(400)
      for (let p = 0; p <= 100; p += 4) {
        bar.style.width = `${p}%`
        await sleep(70)
      }
      await sleep(250)
      finished()
      now.innerHTML = 'Back up now'
      await sleep(3200)
    }, finished)
  }
}

for (const stage of document.querySelectorAll('[data-demo]')) demos[stage.dataset.demo]?.(stage)

// Reveal sections and cards as they come into view.
const reveal = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) {
    e.target.classList.add('in')
    reveal.unobserve(e.target)
  }
}, { threshold: 0.15 })
document.querySelectorAll('.card, .kind, .step, h2').forEach((el, i) => {
  el.classList.add('reveal')
  el.style.transitionDelay = `${(i % 3) * 60}ms`
  reveal.observe(el)
})

// A hairline under the bar once the page scrolls.
const nav = document.getElementById('nav')
addEventListener('scroll', () => nav.classList.toggle('scrolled', scrollY > 8), { passive: true })

// Chromium can tell Intel Macs apart; Safari can't, so Apple silicon stays the default there.
navigator.userAgentData?.getHighEntropyValues?.(['architecture']).then(({ architecture }) => {
  if (architecture !== 'x86') return
  const base = 'https://github.com/KenzieABQ/multisurf/releases/latest/download/'
  document.querySelectorAll('[data-download]').forEach((a) => (a.href = `${base}Multisurf-x64.dmg`))
  const meta = document.querySelector('[data-meta]')
  if (meta) meta.innerHTML = `Free · Intel · macOS 12 or later · <a href="${base}Multisurf-arm64.dmg">Apple silicon?</a>`
}).catch(() => {})

const copy = document.getElementById('copy')
copy?.addEventListener('click', async () => {
  await navigator.clipboard.writeText(document.getElementById('cmd').textContent)
  copy.innerHTML = '<svg><use href="#i-check"/></svg>'
  setTimeout(() => (copy.innerHTML = '<svg><use href="#i-copy"/></svg>'), 1600)
})

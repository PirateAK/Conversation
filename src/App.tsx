import { useState, useRef, useEffect, useCallback } from 'react'

// ─── Types ──────────────────────────────────────────────────────────────────

interface Player {
  name: string
  gender: string
  age: string
  build: string
  hairColor: string
  apparel: string
}

interface Bot {
  name: string
  expertise: string
  personality: string
}

interface Message {
  sender: 'user' | 'bot'
  text: string
  senderName?: string
}

interface Room {
  q: number
  r: number
  title: string
  botIndex: number
  topic: string
  chatHistory: Message[]
  workStatus?: 'queued' | 'working' | 'solved'
  workProblem?: string
  workTurns?: number
  workTarget?: number
}

interface RoamingBot extends Bot {
  id: string
  currentRoom: number
}

// ─── Hex Math ────────────────────────────────────────────────────────────────

const HEX_R = 60
const DIRECTIONS: [number, number][] = [
  [1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1],
]

function hexToPixel(q: number, r: number, cx: number, cy: number) {
  return {
    x: cx + HEX_R * (1.5 * q),
    y: cy + HEX_R * (Math.sqrt(3) / 2 * q + Math.sqrt(3) * r),
  }
}

function pixelToHex(px: number, py: number, cx: number, cy: number) {
  const x = (px - cx) / HEX_R
  const y = (py - cy) / HEX_R
  const q = 2 / 3 * x
  const r = -1 / 3 * x + Math.sqrt(3) / 3 * y
  return cubeRound(q, r)
}

function cubeRound(q: number, r: number) {
  const s = -q - r
  let rq = Math.round(q), rr = Math.round(r), rs = Math.round(s)
  const dq = Math.abs(rq - q), dr = Math.abs(rr - r), ds = Math.abs(rs - s)
  if (dq > dr && dq > ds) rq = -rr - rs
  else if (dr > ds) rr = -rq - rs
  return { q: rq, r: rr }
}

function hexKey(q: number, r: number) { return `${q},${r}` }

function drawHex(
  ctx: CanvasRenderingContext2D,
  cx: number, cy: number, radius: number
) {
  ctx.beginPath()
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 180) * (60 * i)
    const x = cx + radius * Math.cos(a)
    const y = cy + radius * Math.sin(a)
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)
  }
  ctx.closePath()
}

// ─── Constants ───────────────────────────────────────────────────────────────

const EXPERTISE_TOPICS: Record<string, string> = {
  'Science & Geology': 'Geological Formations & Plate Tectonics',
  'Advanced Mathematics': 'Number Theory & Abstract Algebra',
  'Global History': 'Ancient Civilizations & Cultural Exchange',
  'Astronomy': 'Stellar Evolution & Cosmology',
  'Art Philosophy': 'Aesthetics & Conceptual Art Theory',
}

const ROAMING_BOTS: Omit<RoamingBot, 'currentRoom'>[] = [
  { id: 'roamer-lyra', name: 'Lyra', expertise: 'Open Inquiry', personality: 'Curious' },
  { id: 'roamer-morrow', name: 'Morrow', expertise: 'Human Context', personality: 'Empathetic' },
  { id: 'roamer-kite', name: 'Kite', expertise: 'Applied Systems', personality: 'Pragmatic' },
]

const STOP_WORDS = new Set([
  'about', 'after', 'again', 'also', 'because', 'could', 'from', 'have', 'into',
  'just', 'like', 'more', 'that', 'their', 'there', 'these', 'they', 'this',
  'what', 'when', 'where', 'which', 'with', 'would', 'your',
])

function pick<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)]
}

function getBotResponse(
  bot: Bot,
  topic: string | undefined,
  userText: string,
  history: Message[],
): string {
  const terms = userText
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, ' ')
    .split(/\s+/)
    .filter(word => word.length > 3 && !STOP_WORDS.has(word))
  const focus = Array.from(new Set(terms)).slice(0, 2)
  const subject = focus.length
    ? focus.map(word => `“${word}”`).join(' and ')
    : topic?.toLowerCase() ?? 'the idea you raised'
  const isQuestion = userText.includes('?')
  const asksWhy = /\bwhy\b/i.test(userText)
  const asksHow = /\bhow\b/i.test(userText)
  const callbacks = history
    .filter(message => message.sender === 'user')
    .slice(-3, -1)
    .flatMap(message => message.text.toLowerCase().match(/[a-z]{5,}/g) ?? [])
  const callback = callbacks.find(word => terms.includes(word))

  const openings: Record<string, string[]> = {
    Analytical: [
      `I see two layers in ${subject}: the claim itself and the assumptions holding it up.`,
      `The useful signal in ${subject} is the relationship between cause, evidence, and outcome.`,
      `Let's separate what we know about ${subject} from what we're inferring.`,
    ],
    Idealistic: [
      `${subject} feels important because it asks what kind of future we want to make possible.`,
      `There is a hopeful tension in ${subject}: constraints are real, but so is our capacity to redesign them.`,
      `I keep returning to the human possibility inside ${subject}, not only the technical answer.`,
    ],
    Skeptical: [
      `Before accepting the premise around ${subject}, I'd test where it stops being true.`,
      `My first instinct is to ask what evidence would change our minds about ${subject}.`,
      `${subject} may be right, but the strongest counterexample deserves a place in the discussion.`,
    ],
    Curious: [
      `I'm curious about the connection you're making around ${subject}.`,
      `${subject} opens several paths at once; the least obvious one may be the most revealing.`,
      `What catches my attention in ${subject} is what hasn't been said yet.`,
    ],
    Empathetic: [
      `I hear more than an abstract question in ${subject}; there is a lived consequence underneath it.`,
      `${subject} can look very different depending on who carries the risk and who gets heard.`,
      `The human part of ${subject} matters here as much as the cleanest explanation.`,
    ],
    Pragmatic: [
      `I'd turn ${subject} into a small decision we can test rather than a perfect answer.`,
      `The practical question around ${subject} is what we can observe, change, and measure next.`,
      `${subject} becomes clearer if we define one constraint and one useful outcome.`,
    ],
  }

  const continuations = asksWhy
    ? [
        'A likely reason is that incentives and feedback loops reinforce each other, even when nobody intends the final result.',
        'The cause is probably not singular; context, incentives, and timing are interacting.',
      ]
    : asksHow
      ? [
          'I would start with a reversible experiment, compare it with a baseline, and let the result shape the next step.',
          'A workable path is to map the actors, identify the tightest constraint, and test one intervention at a time.',
        ]
      : isQuestion
        ? [
            'My provisional answer is yes, but only if we state the trade-off explicitly and watch for second-order effects.',
            'I would not reduce it to yes or no; the answer changes with scale, context, and who bears the cost.',
          ]
        : [
            'That framing is plausible, though it becomes stronger if we name the trade-off it creates.',
            'The next useful move is to look for a concrete example that could either support or break the idea.',
          ]

  const closing = callback
    ? `It also connects back to your earlier point about ${callback}; the two may be part of the same pattern.`
    : topic
      ? `Within ${topic.toLowerCase()}, what example would you use to pressure-test that view?`
      : pick([
          'Which part of that feels most consequential to you?',
          'What experience led you to frame it that way?',
          'Would you rather explore the risk or the opportunity first?',
        ])

  return `${pick(openings[bot.personality] ?? openings.Analytical)} ${pick(continuations)} ${closing}`
}

function getAutonomousUpdate(
  bot: Bot,
  room: Room,
  turn: number,
  isFinal: boolean,
): string {
  const problem = room.workProblem ?? 'the current problem'
  const terms = problem
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, ' ')
    .split(/\s+/)
    .filter(word => word.length > 3 && !STOP_WORDS.has(word))
  const focus = Array.from(new Set(terms)).slice(0, 3).join(', ') || 'the central constraint'

  if (isFinal) {
    return `SOLUTION FOUND — For “${problem}”, the council proposes a staged approach: first define a measurable outcome around ${focus}; then test the smallest reversible intervention; finally compare the result with the original conditions before scaling. The key safeguard is to document the trade-offs and assign a clear review point.`
  }

  const phases = [
    `Background analysis ${turn + 1}: I am defining the problem boundary around ${focus}. The first task is to separate the desired outcome from assumptions that may only look like constraints.`,
    `Background analysis ${turn + 1}: I tested the leading idea against a failure case. The solution needs a feedback loop, a measurable threshold, and a way to reverse course if the side effects outweigh the benefit.`,
    `Background analysis ${turn + 1}: I am combining the strongest pieces into a practical sequence: establish a baseline, change one variable, observe the result, and only then expand the intervention.`,
    `Background analysis ${turn + 1}: The remaining uncertainty is ownership. A workable solution should identify who acts, what evidence they collect, and when the council reviews the outcome.`,
  ]

  const perspective: Record<string, string> = {
    Analytical: 'I am checking each step for unsupported assumptions.',
    Idealistic: 'I am also preserving the larger human outcome, not just efficiency.',
    Skeptical: 'I am actively looking for the counterexample that would break this plan.',
    Curious: 'I am exploring an alternate path in case the obvious framing is too narrow.',
    Empathetic: 'I am accounting for who carries the risk and who may be overlooked.',
    Pragmatic: 'I am keeping the next action small enough to test and reverse.',
  }

  return `${phases[turn % phases.length]} ${perspective[bot.personality] ?? perspective.Analytical}`
}

const MAX_ROOMS = 4

// ─── Setup Overlay ───────────────────────────────────────────────────────────

function SetupOverlay({ onEnter }: { onEnter: (p: Player, bots: Bot[]) => void }) {
  const [exiting, setExiting] = useState(false)

  const [player, setPlayer] = useState<Player>({
    name: '', gender: 'Male', age: '', build: 'Average',
    hairColor: 'Brown', apparel: 'Casual Hoodie',
  })

  const [bots, setBots] = useState<Bot[]>([
    { name: '', expertise: 'Science & Geology', personality: 'Analytical' },
    { name: '', expertise: 'Advanced Mathematics', personality: 'Idealistic' },
    { name: '', expertise: 'Astronomy', personality: 'Skeptical' },
  ])

  const [errors, setErrors] = useState<string[]>([])

  function updatePlayer(field: keyof Player, val: string) {
    setPlayer(prev => ({ ...prev, [field]: val }))
  }

  function updateBot(i: number, field: keyof Bot, val: string) {
    setBots(prev => prev.map((b, idx) => idx === i ? { ...b, [field]: val } : b))
  }

  function validate(): boolean {
    const errs: string[] = []
    if (!player.name.trim()) errs.push('Avatar name is required.')
    if (!player.age.trim() || isNaN(Number(player.age))) errs.push('Valid age is required.')
    bots.forEach((b, i) => {
      if (!b.name.trim()) errs.push(`Bot ${i + 1} name is required.`)
    })
    setErrors(errs)
    return errs.length === 0
  }

  function handleEnter() {
    if (!validate()) return
    setExiting(true)
    setTimeout(() => onEnter(player, bots), 550)
  }

  return (
    <div className={`setup-overlay${exiting ? ' exiting' : ''}`}>
      <div className="setup-card">
        {/* Header */}
        <div style={{ marginBottom: '2rem', textAlign: 'center' }}>
          <div style={{
            fontFamily: 'JetBrains Mono, monospace',
            fontSize: '0.6rem',
            letterSpacing: '0.25em',
            color: 'var(--accent-cyan)',
            textTransform: 'uppercase',
            marginBottom: '0.6rem',
          }}>
            ◈ Conversation Protocol v1.0 ◈
          </div>
          <h1 style={{
            fontFamily: 'Orbitron, sans-serif',
            fontSize: 'clamp(1.2rem, 3vw, 1.8rem)',
            fontWeight: 900,
            color: 'var(--text-primary)',
            letterSpacing: '0.05em',
          }}>
            Identity &amp; Think-Tank Setup
          </h1>
          <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '0.4rem' }}>
            Configure your avatar and AI council before entering the hive.
          </p>
        </div>

        {/* Player Section */}
        <SectionLabel label="01 — Player Avatar" />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginTop: '1rem' }}>
          <div style={{ gridColumn: '1 / -1' }}>
            <label className="form-label">Avatar Name</label>
            <input
              className="form-input"
              placeholder="Enter designation..."
              value={player.name}
              onChange={e => updatePlayer('name', e.target.value)}
            />
          </div>
          <Field label="Gender">
            <select className="form-input" value={player.gender} onChange={e => updatePlayer('gender', e.target.value)}>
              <option>Male</option><option>Female</option>
            </select>
          </Field>
          <Field label="Age">
            <input className="form-input" type="number" min={1} max={120} placeholder="e.g. 28"
              value={player.age} onChange={e => updatePlayer('age', e.target.value)} />
          </Field>
          <Field label="Body Build">
            <select className="form-input" value={player.build} onChange={e => updatePlayer('build', e.target.value)}>
              <option>Slim</option><option>Average</option><option>Athletic</option>
            </select>
          </Field>
          <Field label="Hair Color">
            <select className="form-input" value={player.hairColor} onChange={e => updatePlayer('hairColor', e.target.value)}>
              <option>Brown</option><option>Black</option><option>Blonde</option><option>Red</option>
            </select>
          </Field>
          <div style={{ gridColumn: '1 / -1' }}>
            <Field label="Apparel Style">
              <select className="form-input" value={player.apparel} onChange={e => updatePlayer('apparel', e.target.value)}>
                <option>Casual Hoodie</option>
                <option>Lab Coat</option>
                <option>Futuristic Flightsuit</option>
                <option>Business Casual</option>
              </select>
            </Field>
          </div>
        </div>

        <hr className="section-divider" />

        {/* Bot Section */}
        <SectionLabel label="02 — AI Bot Council (3 Required)" />
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '1rem' }}>
          {bots.map((bot, i) => (
            <div key={i} className="bot-card">
              <div className="bot-index-badge">BOT-0{i + 1}</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.75rem' }}>
                <div style={{ gridColumn: '1 / -1' }}>
                  <label className="form-label">Bot Name</label>
                  <input className="form-input" placeholder={`Designation ${i + 1}...`}
                    value={bot.name} onChange={e => updateBot(i, 'name', e.target.value)} />
                </div>
                <Field label="Core Expertise">
                  <select className="form-input" value={bot.expertise}
                    onChange={e => updateBot(i, 'expertise', e.target.value)}>
                    <option>Science & Geology</option>
                    <option>Advanced Mathematics</option>
                    <option>Global History</option>
                    <option>Astronomy</option>
                    <option>Art Philosophy</option>
                  </select>
                </Field>
                <Field label="Personality Matrix">
                  <select className="form-input" value={bot.personality}
                    onChange={e => updateBot(i, 'personality', e.target.value)}>
                    <option>Analytical</option>
                    <option>Idealistic</option>
                    <option>Skeptical</option>
                  </select>
                </Field>
                <Field label="Assigned Topic">
                  <div className="form-input" style={{
                    color: 'var(--accent-amber)',
                    fontFamily: 'JetBrains Mono, monospace',
                    fontSize: '0.7rem',
                    cursor: 'default',
                  }}>
                    {EXPERTISE_TOPICS[bot.expertise] ?? '—'}
                  </div>
                </Field>
              </div>
            </div>
          ))}
        </div>

        {/* Errors */}
        {errors.length > 0 && (
          <div style={{
            marginTop: '1.5rem',
            padding: '0.8rem 1rem',
            background: 'rgba(239,68,68,0.08)',
            border: '1px solid rgba(239,68,68,0.3)',
            borderRadius: '2px',
          }}>
            {errors.map((e, i) => (
              <div key={i} style={{ fontSize: '0.75rem', color: '#f87171', marginBottom: i < errors.length - 1 ? '0.3rem' : 0 }}>
                ✕ {e}
              </div>
            ))}
          </div>
        )}

        <button className="btn-enter" onClick={handleEnter}>
          ◈ Enter Conversation World ◈
        </button>
      </div>
    </div>
  )
}

function SectionLabel({ label }: { label: string }) {
  return (
    <div style={{
      fontFamily: 'JetBrains Mono, monospace',
      fontSize: '0.6rem',
      letterSpacing: '0.18em',
      color: 'var(--accent-cyan)',
      textTransform: 'uppercase',
      display: 'flex',
      alignItems: 'center',
      gap: '0.75rem',
    }}>
      {label}
      <div style={{ flex: 1, height: '1px', background: 'var(--border-subtle)' }} />
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="form-label">{label}</label>
      {children}
    </div>
  )
}

// ─── Main Canvas World ────────────────────────────────────────────────────────

interface DragState {
  roomIndex: number
  startMouseX: number
  startMouseY: number
  mouseX: number
  mouseY: number
  hasMoved: boolean
}

function drawRoomHex(
  ctx: CanvasRenderingContext2D,
  x: number, y: number,
  room: Room,
  bot: Bot | undefined,
  visitors: RoamingBot[],
  isSelected: boolean,
  alpha: number,
) {
  ctx.save()
  ctx.globalAlpha = alpha

  if (isSelected) {
    drawHex(ctx, x, y, HEX_R + 6)
    ctx.fillStyle = 'rgba(56,189,248,0.12)'
    ctx.fill()
  }

  drawHex(ctx, x, y, HEX_R - 2)
  const hexGrad = ctx.createRadialGradient(x, y - 10, 0, x, y, HEX_R)
  hexGrad.addColorStop(0, isSelected ? '#1d3a52' : '#1a2840')
  hexGrad.addColorStop(1, isSelected ? '#0f2235' : '#0d1b2e')
  ctx.fillStyle = hexGrad
  ctx.fill()

  ctx.strokeStyle = isSelected ? 'rgba(56,189,248,0.9)' : 'rgba(56,189,248,0.25)'
  ctx.lineWidth = isSelected ? 2 : 1
  ctx.stroke()

  drawHex(ctx, x, y, HEX_R * 0.7)
  ctx.strokeStyle = isSelected ? 'rgba(56,189,248,0.2)' : 'rgba(56,189,248,0.08)'
  ctx.lineWidth = 1
  ctx.stroke()

  const indicatorColors: Record<string, string> = {
    Analytical: '#38bdf8', Idealistic: '#a78bfa', Skeptical: '#f59e0b',
    Curious: '#38bdf8', Empathetic: '#f59e0b', Pragmatic: '#4ade80',
  }
  const dotColor = indicatorColors[bot?.personality ?? 'Analytical'] ?? '#38bdf8'

  ctx.beginPath()
  ctx.arc(x, y - HEX_R * 0.52, 4, 0, Math.PI * 2)
  ctx.fillStyle = dotColor
  ctx.fill()

  ctx.fillStyle = isSelected ? '#e2e8f0' : '#94a3b8'
  ctx.font = `600 11px "Orbitron", sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const words = room.title.split(' ')
  const lines: string[] = []
  let cur = ''
  words.forEach(w => {
    const test = cur ? `${cur} ${w}` : w
    if (ctx.measureText(test).width > HEX_R * 1.4) { if (cur) lines.push(cur); cur = w }
    else cur = test
  })
  if (cur) lines.push(cur)
  const lineH = 14
  const totalH = lines.length * lineH
  lines.forEach((line, li) => ctx.fillText(line, x, y - totalH / 2 + li * lineH + lineH / 2))

  if (bot) {
    ctx.fillStyle = dotColor
    ctx.font = `500 9px "JetBrains Mono", monospace`
    ctx.fillText(bot.name.toUpperCase(), x, y + HEX_R * 0.48)
  }

  visitors.slice(0, 3).forEach((visitor, index) => {
    ctx.beginPath()
    ctx.arc(x - 10 + index * 10, y + HEX_R * 0.7, 3, 0, Math.PI * 2)
    ctx.fillStyle = indicatorColors[visitor.personality] ?? '#2dd4bf'
    ctx.fill()
  })

  ctx.restore()
}

function World({ player, bots }: { player: Player; bots: Bot[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const animRef = useRef<number>(0)
  const hoveredRef = useRef<{ q: number; r: number; type: 'room' | 'placer' } | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const roomsRef = useRef<Room[]>([])
  const selectedRef = useRef<number | null>(null)

  const [rooms, setRooms] = useState<Room[]>(() => {
    // Starting positions: center + adjacent neighbors for each extra bot
    const startPositions: [number, number][] = [[0, 0], [1, 0], [0, -1], [-1, 1]]
    return bots.map((bot, i) => ({
      q: startPositions[i][0],
      r: startPositions[i][1],
      title: i === 0 ? 'Central Nexus' : `${bot.name}'s Annex`,
      botIndex: i,
      topic: EXPERTISE_TOPICS[bot.expertise] ?? bot.expertise,
      chatHistory: [],
    }))
  })
  roomsRef.current = rooms

  const [selectedRoom, setSelectedRoom] = useState<number | null>(null)
  selectedRef.current = selectedRoom

  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [chatInput, setChatInput] = useState('')
  const [typing, setTyping] = useState(false)
  const chatLogRef = useRef<HTMLDivElement>(null)
  const [roamingBots, setRoamingBots] = useState<RoamingBot[]>(() =>
    ROAMING_BOTS.map((bot, index) => ({ ...bot, currentRoom: index % bots.length })),
  )
  const roamingBotsRef = useRef(roamingBots)
  roamingBotsRef.current = roamingBots
  const previousActiveRoomRef = useRef<number | null>(null)

  function getPlacers(currentRooms: Room[]): { q: number; r: number }[] {
    if (currentRooms.length >= MAX_ROOMS) return []
    const occupied = new Set(currentRooms.map(r => hexKey(r.q, r.r)))
    const candidates = new Set<string>()
    currentRooms.forEach(room => {
      DIRECTIONS.forEach(([dq, dr]) => {
        const nk = hexKey(room.q + dq, room.r + dr)
        if (!occupied.has(nk)) candidates.add(nk)
      })
    })
    return Array.from(candidates).map(k => {
      const [q, r] = k.split(',').map(Number)
      return { q, r }
    })
  }

  // ─── Draw ────────────────────────────────────────────────────────────────

  const draw = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')!
    const W = canvas.width, H = canvas.height
    const cx = W / 2, cy = H / 2

    ctx.clearRect(0, 0, W, H)

    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.6)
    grad.addColorStop(0, '#0f172a')
    grad.addColorStop(1, '#0b0f19')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, W, H)

    ctx.fillStyle = 'rgba(56,189,248,0.04)'
    for (let x = 0; x < W; x += 40) {
      for (let y = 0; y < H; y += 40) {
        ctx.beginPath()
        ctx.arc(x, y, 1, 0, Math.PI * 2)
        ctx.fill()
      }
    }

    const currentRooms = roomsRef.current
    const drag = dragRef.current
    const isDragging = drag !== null && drag.hasMoved
    const placers = getPlacers(currentRooms)
    const hov = hoveredRef.current
    const selIdx = selectedRef.current

    // Drop target: hex under cursor while dragging
    let dropTargetQ: number | null = null
    let dropTargetR: number | null = null
    if (isDragging && drag) {
      const th = pixelToHex(drag.mouseX, drag.mouseY, cx, cy)
      const draggedRoom = currentRooms[drag.roomIndex]
      if (!(th.q === draggedRoom.q && th.r === draggedRoom.r)) {
        dropTargetQ = th.q
        dropTargetR = th.r
      }
    }

    // Drop target highlight
    if (dropTargetQ !== null && dropTargetR !== null) {
      const { x, y } = hexToPixel(dropTargetQ, dropTargetR, cx, cy)
      drawHex(ctx, x, y, HEX_R + 4)
      ctx.fillStyle = 'rgba(56,189,248,0.14)'
      ctx.fill()
      ctx.strokeStyle = 'rgba(56,189,248,0.7)'
      ctx.lineWidth = 2
      ctx.setLineDash([6, 4])
      ctx.stroke()
      ctx.setLineDash([])
    }

    // Placer nodes (hide if dragging)
    if (!isDragging) {
      placers.forEach(({ q, r }) => {
        const { x, y } = hexToPixel(q, r, cx, cy)
        const isHov = hov?.type === 'placer' && hov.q === q && hov.r === r
        const pr = HEX_R * 0.55
        drawHex(ctx, x, y, pr)
        ctx.fillStyle = isHov ? 'rgba(34,197,94,0.18)' : 'rgba(34,197,94,0.07)'
        ctx.fill()
        ctx.strokeStyle = isHov ? 'rgba(34,197,94,0.9)' : 'rgba(34,197,94,0.35)'
        ctx.lineWidth = 1
        ctx.stroke()
        ctx.fillStyle = isHov ? '#4ade80' : 'rgba(34,197,94,0.6)'
        ctx.font = `${isHov ? 'bold ' : ''}18px "Inter", sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText('+', x, y)
      })
    }

    // Static rooms
    currentRooms.forEach((room, idx) => {
      if (isDragging && drag && idx === drag.roomIndex) return // skip — drawn as float
      const { x, y } = hexToPixel(room.q, room.r, cx, cy)
      const isSelected = selIdx === idx
      const isHov = !isDragging && hov?.type === 'room' && hov.q === room.q && hov.r === room.r

      if (isHov && !isSelected) {
        drawHex(ctx, x, y, HEX_R + 6)
        ctx.fillStyle = 'rgba(56,189,248,0.06)'
        ctx.fill()
      }
      drawRoomHex(
        ctx,
        x,
        y,
        room,
        bots[room.botIndex],
        roamingBots.filter(visitor => visitor.currentRoom === idx),
        isSelected,
        1,
      )
    })

    // Ghost at original position while dragging
    if (isDragging && drag) {
      const ghost = currentRooms[drag.roomIndex]
      const { x, y } = hexToPixel(ghost.q, ghost.r, cx, cy)
      drawHex(ctx, x, y, HEX_R - 2)
      ctx.fillStyle = 'rgba(56,189,248,0.04)'
      ctx.fill()
      ctx.strokeStyle = 'rgba(56,189,248,0.2)'
      ctx.lineWidth = 1
      ctx.setLineDash([5, 5])
      ctx.stroke()
      ctx.setLineDash([])
    }

    // Floating dragged hex
    if (isDragging && drag) {
      const room = currentRooms[drag.roomIndex]
      drawRoomHex(
        ctx,
        drag.mouseX,
        drag.mouseY,
        room,
        bots[room.botIndex],
        roamingBots.filter(visitor => visitor.currentRoom === drag.roomIndex),
        false,
        0.88,
      )
      // Subtle lift shadow
      ctx.save()
      ctx.globalAlpha = 0.18
      drawHex(ctx, drag.mouseX, drag.mouseY + 6, HEX_R - 2)
      ctx.fillStyle = '#000'
      ctx.fill()
      ctx.restore()
    }
  }, [bots, roamingBots])

  // Resize handler
  const resize = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = window.innerWidth * dpr
    canvas.height = window.innerHeight * dpr
    const ctx = canvas.getContext('2d')!
    ctx.scale(dpr, dpr)
    draw()
  }, [draw])

  useEffect(() => {
    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [resize])

  useEffect(() => { draw() }, [draw, rooms, selectedRoom])

  useEffect(() => {
    const interval = window.setInterval(() => {
      setRoamingBots(current => current.map(visitor => {
        if (roomsRef.current.length < 2 || Math.random() > 0.65) return visitor
        const choices = roomsRef.current
          .map((_, index) => index)
          .filter(index => index !== visitor.currentRoom)
        return { ...visitor, currentRoom: pick(choices) }
      }))
    }, 6500)
    return () => window.clearInterval(interval)
  }, [])

  const activeRoom = sidebarOpen ? selectedRoom : null

  useEffect(() => {
    const previousRoom = previousActiveRoomRef.current

    setRooms(current => current.map((room, index) => {
      if (index === previousRoom && previousRoom !== activeRoom && room.workStatus === 'queued') {
        return { ...room, workStatus: 'working' }
      }
      if (index === activeRoom && room.workStatus === 'working') {
        return { ...room, workStatus: 'queued' }
      }
      return room
    }))

    previousActiveRoomRef.current = activeRoom
  }, [activeRoom])

  useEffect(() => {
    const interval = window.setInterval(() => {
      setRooms(current => current.map((room, roomIndex) => {
        if (room.workStatus !== 'working' || !room.workProblem) return room

        const turn = room.workTurns ?? 0
        const target = room.workTarget ?? 4
        const isFinal = turn + 1 >= target
        const visitors = roamingBotsRef.current.filter(bot => bot.currentRoom === roomIndex)
        const participants: Bot[] = [bots[room.botIndex], ...visitors]
        const speaker = participants[turn % participants.length]
        const update = getAutonomousUpdate(speaker, room, turn, isFinal)

        return {
          ...room,
          workStatus: isFinal ? 'solved' : 'working',
          workTurns: turn + 1,
          chatHistory: [
            ...room.chatHistory,
            { sender: 'bot', senderName: speaker.name, text: update },
          ],
        }
      }))
    }, 3500)

    return () => window.clearInterval(interval)
  }, [bots])

  // ─── Hit testing ─────────────────────────────────────────────────────────

  function canvasCoords(e: React.MouseEvent<HTMLCanvasElement>) {
    const rect = canvasRef.current!.getBoundingClientRect()
    return { mx: e.clientX - rect.left, my: e.clientY - rect.top, cx: rect.width / 2, cy: rect.height / 2 }
  }

  function getRoomAt(q: number, r: number) {
    return roomsRef.current.findIndex(rm => rm.q === q && rm.r === r)
  }

  // ─── Mouse handlers ───────────────────────────────────────────────────────

  function handleMouseDown(e: React.MouseEvent<HTMLCanvasElement>) {
    const { mx, my, cx, cy } = canvasCoords(e)
    const { q, r } = pixelToHex(mx, my, cx, cy)
    const roomIndex = getRoomAt(q, r)
    if (roomIndex === -1) return
    dragRef.current = { roomIndex, startMouseX: mx, startMouseY: my, mouseX: mx, mouseY: my, hasMoved: false }
  }

  function handleMouseMove(e: React.MouseEvent<HTMLCanvasElement>) {
    const { mx, my, cx, cy } = canvasCoords(e)
    const canvas = canvasRef.current!

    if (dragRef.current) {
      const d = dragRef.current
      const dist = Math.hypot(mx - d.startMouseX, my - d.startMouseY)
      if (dist > 8) d.hasMoved = true
      d.mouseX = mx
      d.mouseY = my
      canvas.style.cursor = d.hasMoved ? 'grabbing' : 'grab'
      cancelAnimationFrame(animRef.current)
      animRef.current = requestAnimationFrame(draw)
      return
    }

    const { q, r } = pixelToHex(mx, my, cx, cy)
    const roomIdx = getRoomAt(q, r)
    const placers = getPlacers(roomsRef.current)
    const isRoom = roomIdx !== -1
    const isPlacer = placers.some(p => p.q === q && p.r === r)

    hoveredRef.current = isRoom
      ? { q, r, type: 'room' }
      : isPlacer ? { q, r, type: 'placer' } : null
    canvas.style.cursor = (isRoom || isPlacer) ? 'pointer' : 'default'

    cancelAnimationFrame(animRef.current)
    animRef.current = requestAnimationFrame(draw)
  }

  function handleMouseUp(e: React.MouseEvent<HTMLCanvasElement>) {
    const drag = dragRef.current
    dragRef.current = null
    const canvas = canvasRef.current!
    canvas.style.cursor = 'default'

    const { mx, my, cx, cy } = canvasCoords(e)

    if (!drag) return

    if (!drag.hasMoved) {
      // Treat as click
      const { q, r } = pixelToHex(mx, my, cx, cy)
      const roomIdx = getRoomAt(q, r)
      if (roomIdx !== -1) {
        setSelectedRoom(roomIdx)
        setSidebarOpen(true)
      } else {
        const placers = getPlacers(roomsRef.current)
        const placer = placers.find(p => {
          const ph = pixelToHex(mx, my, cx, cy)
          return p.q === ph.q && p.r === ph.r
        })
        if (placer && roomsRef.current.length < MAX_ROOMS) {
          buildRoom(placer.q, placer.r)
        } else {
          setSidebarOpen(false)
          setSelectedRoom(null)
        }
      }
      draw()
      return
    }

    // Finalize drag
    const target = pixelToHex(drag.mouseX, drag.mouseY, cx, cy)
    const draggedRoom = roomsRef.current[drag.roomIndex]
    if (target.q === draggedRoom.q && target.r === draggedRoom.r) {
      draw(); return
    }

    const swapIdx = getRoomAt(target.q, target.r)

    setRooms(prev => {
      const next = prev.map(r => ({ ...r }))
      if (swapIdx !== -1) {
        // Swap positions
        const tmp = { q: next[drag.roomIndex].q, r: next[drag.roomIndex].r }
        next[drag.roomIndex].q = next[swapIdx].q
        next[drag.roomIndex].r = next[swapIdx].r
        next[swapIdx].q = tmp.q
        next[swapIdx].r = tmp.r
      } else {
        // Move to empty hex
        next[drag.roomIndex].q = target.q
        next[drag.roomIndex].r = target.r
      }
      return next
    })
  }

  function handleMouseLeave() {
    dragRef.current = null
    hoveredRef.current = null
    canvasRef.current!.style.cursor = 'default'
    cancelAnimationFrame(animRef.current)
    animRef.current = requestAnimationFrame(draw)
  }

  function buildRoom(q: number, r: number) {
    const nextBotIndex = Math.min(roomsRef.current.length, bots.length - 1)
    const bot = bots[nextBotIndex]
    const newRoom: Room = {
      q, r,
      title: `${bot.name}'s Annex`,
      botIndex: nextBotIndex,
      topic: EXPERTISE_TOPICS[bot.expertise] ?? bot.expertise,
      chatHistory: [],
    }
    setRooms(prev => [...prev, newRoom])
  }

  function handleCanvasClick(e: React.MouseEvent<HTMLCanvasElement>) {
    // Placer clicks handled in mouseUp for non-drag; this catches background clicks
    const { mx, my, cx, cy } = canvasCoords(e)
    const { q, r } = pixelToHex(mx, my, cx, cy)
    const roomIdx = getRoomAt(q, r)
    const placers = getPlacers(roomsRef.current)
    const isPlacer = placers.some(p => p.q === q && p.r === r)
    if (roomIdx === -1 && !isPlacer) {
      setSidebarOpen(false)
      setSelectedRoom(null)
    }
  }

  // Chat
  function scrollToBottom() {
    requestAnimationFrame(() => {
      if (chatLogRef.current) {
        chatLogRef.current.scrollTop = chatLogRef.current.scrollHeight
      }
    })
  }

  function sendMessage() {
    if (!chatInput.trim() || selectedRoom === null || typing) return
    const text = chatInput.trim()
    const roomIndex = selectedRoom
    const workTarget = 3 + Math.floor(Math.random() * 3)
    setChatInput('')

    setRooms(prev => prev.map((rm, i) =>
      i === roomIndex
        ? {
            ...rm,
            chatHistory: [...rm.chatHistory, { sender: 'user', text }],
            workStatus: 'queued',
            workProblem: text,
            workTurns: 0,
            workTarget,
          }
        : rm
    ))
    scrollToBottom()
    setTyping(true)

    setTimeout(() => {
      setRooms(prev => {
        const room = prev[roomIndex]
        if (!room) return prev
        const bot = bots[room.botIndex]
        const reply = getBotResponse(bot, room.topic, text, room.chatHistory)
        const visitor = roamingBots.find(roamer => roamer.currentRoom === roomIndex)
        const visitorReply = visitor && Math.random() < 0.72
          ? getBotResponse(visitor, undefined, text, room.chatHistory)
          : null
        const responses: Message[] = [
          { sender: 'bot', senderName: bot.name, text: reply },
          ...(visitorReply && visitor
            ? [{ sender: 'bot' as const, senderName: visitor.name, text: visitorReply }]
            : []),
        ]
        return prev.map((rm, i) =>
          i === roomIndex
            ? { ...rm, chatHistory: [...rm.chatHistory, ...responses] }
            : rm
        )
      })
      setTyping(false)
      scrollToBottom()
    }, 800 + Math.random() * 400)
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage() }
  }

  const currentRoom = selectedRoom !== null ? rooms[selectedRoom] : null
  const currentBot = currentRoom ? bots[currentRoom.botIndex] : null
  const currentVisitors = selectedRoom === null
    ? []
    : roamingBots.filter(bot => bot.currentRoom === selectedRoom)
  const workingRoomCount = rooms.filter(room => room.workStatus === 'working').length

  useEffect(() => { scrollToBottom() }, [currentRoom?.chatHistory.length])
  useEffect(() => { draw() }, [rooms, selectedRoom, draw])

  return (
    <>
      {/* Canvas */}
      <div className="canvas-wrap">
        <canvas
          ref={canvasRef}
          style={{ width: '100%', height: '100%' }}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseLeave}
          onClick={handleCanvasClick}
        />
      </div>

      {/* Aesthetic overlays */}
      <div className="scanlines" />
      <div className="corner-tl" />
      <div className="corner-br" />

      {/* HUD */}
      <div className="hud">
        <div className="hud-title">{player.name}'s Hive Cluster</div>
        <div className="hud-subtitle">{player.apparel} Frame Active</div>
        <div className="hud-stat">
          ▸ Built Rooms: {rooms.length} / {MAX_ROOMS} (Basic Pack)
        </div>
        <div className="hud-stat roaming-stat">
          ◇ Roaming agents: {roamingBots.length} active
        </div>
        <div className="hud-stat council-stat">
          ◌ Background councils: {workingRoomCount} reasoning
        </div>
        <div className="hud-hint">
          Click a room to open its chat loop.<br />
          Drag rooms to rearrange the hive.<br />
          Click green <span style={{ color: 'var(--accent-green)' }}>+</span> nodes to expand.
        </div>
      </div>

      {/* Sidebar */}
      <div className={`sidebar${sidebarOpen ? ' open' : ''}`}>
        <div className="sidebar-header">
          <div className="sidebar-room-title">
            {currentRoom?.title ?? '—'}
          </div>
          <div className="sidebar-topic">
            ◈ {currentRoom?.topic ?? '—'}
          </div>
          {currentRoom?.workStatus && (
            <div className={`council-status ${currentRoom.workStatus}`}>
              <span className="council-status-signal" />
              {currentRoom.workStatus === 'solved'
                ? 'Solution reached'
                : currentRoom.workStatus === 'working'
                  ? 'Council reasoning in background'
                  : 'Council paused while you are here'}
            </div>
          )}
          {currentBot && (
            <div style={{
              marginTop: '0.5rem',
              fontFamily: 'JetBrains Mono, monospace',
              fontSize: '0.58rem',
              color: 'var(--text-muted)',
              letterSpacing: '0.08em',
            }}>
              Resident: <span style={{ color: 'var(--text-secondary)' }}>{currentBot.name}</span>
              {' · '}
              <span style={{ color: 'var(--text-muted)' }}>{currentBot.personality}</span>
            </div>
          )}
          {currentVisitors.length > 0 && (
            <div className="visitor-roster">
              <span className="visitor-roster-label">In this room</span>
              {currentVisitors.map(visitor => (
                <span className="visitor-chip" key={visitor.id}>
                  <span className={`visitor-signal ${visitor.personality.toLowerCase()}`} />
                  {visitor.name} · {visitor.personality}
                </span>
              ))}
            </div>
          )}
          <button className="sidebar-close" onClick={() => { setSidebarOpen(false); setSelectedRoom(null) }}>
            ✕
          </button>
        </div>

        <div className="chat-log" ref={chatLogRef}>
          {currentRoom?.chatHistory.length === 0 && (
            <div style={{
              textAlign: 'center',
              color: 'var(--text-muted)',
              fontSize: '0.75rem',
              fontFamily: 'JetBrains Mono, monospace',
              padding: '2rem 1rem',
              letterSpacing: '0.05em',
            }}>
              ◈ Channel open. Begin transmission. ◈
            </div>
          )}
          {currentRoom?.chatHistory.map((msg, i) => (
            <div key={i} className={`chat-bubble ${msg.sender}`}>
              {msg.sender === 'bot' && (
                <span className="bot-name-tag">{msg.senderName ?? currentBot?.name ?? 'Bot'}</span>
              )}
              {msg.text}
            </div>
          ))}
          {typing && (
            <div className="typing-indicator">
              <span className="typing-dot" />
              <span className="typing-dot" />
              <span className="typing-dot" />
            </div>
          )}
        </div>

        <div className="chat-input-area">
          <input
            className="chat-input"
            placeholder="Transmit a message..."
            value={chatInput}
            onChange={e => setChatInput(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={typing}
          />
          <button className="chat-send" onClick={sendMessage} disabled={typing}>
            SEND
          </button>
        </div>
      </div>
    </>
  )
}

// ─── Root ─────────────────────────────────────────────────────────────────────

export default function App() {
  const [phase, setPhase] = useState<'setup' | 'world'>('setup')
  const [player, setPlayer] = useState<Player | null>(null)
  const [bots, setBots] = useState<Bot[]>([])

  function handleEnter(p: Player, b: Bot[]) {
    setPlayer(p)
    setBots(b)
    setPhase('world')
  }

  return (
    <div style={{ width: '100%', height: '100%', position: 'relative', overflow: 'hidden' }}>
      {phase === 'setup' && <SetupOverlay onEnter={handleEnter} />}
      {phase === 'world' && player && bots.length > 0 && (
        <World player={player} bots={bots} />
      )}
    </div>
  )
}

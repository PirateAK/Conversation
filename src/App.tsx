import { useState, useRef, useEffect, useCallback } from 'react'
import {
  loadCentralNexus,
  sendCentralNexusMessage,
  type PersistentMessage,
} from './supabaseApi'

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
  id?: string
  createdAt?: string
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

function getKnownFactualResponse(bot: Bot, userText: string): string | null {
  const normalized = userText.toLowerCase()
  const asksAboutSunDistance = normalized.includes('sun')
    && (
      normalized.includes('distance')
      || normalized.includes('how close')
      || normalized.includes('spacecraft')
    )

  if (!asksAboutSunDistance) return null

  const facts = 'Earth is about 149.6 million km (93 million miles), or 1 astronomical unit, from the Sun on average. Sunlight takes roughly 8 minutes 20 seconds to reach us.'
  const currentLimit = 'The closest demonstrated approach is NASA’s uncrewed Parker Solar Probe: about 6.1 million km (3.8 million miles) above the visible solar surface at perihelion. Its carbon-composite heat shield faces temperatures near 1,400°C while keeping the instruments behind it near room temperature.'
  const perspective: Record<string, string> = {
    Analytical: 'That closest approach is roughly 4% of the Earth–Sun distance. It is a proven operating point for one purpose-built probe, not a universal safe distance for other spacecraft.',
    Idealistic: 'Future probes may go closer with better heat rejection, autonomous navigation, and shielding, but today Parker defines the demonstrated frontier.',
    Skeptical: '“Safe” needs qualification: Parker survives only while correctly oriented behind its shield. A conventional satellite would fail much farther out, and no present crewed spacecraft is designed for this trajectory.',
    Curious: 'The limiting problem is not simply temperature; solar radiation, charged particles, communications geometry, and keeping the shield precisely pointed all matter.',
    Empathetic: 'For people, the answer is very different: no current crewed spacecraft has the radiation protection, thermal system, or mission design required to approach as closely as Parker.',
    Pragmatic: 'With today’s hardware, the defensible flight envelope is Parker’s proven 6.1-million-km approach for an uncrewed, specially shielded probe. Other craft should not use that figure without equivalent protection.',
  }

  return `${facts} ${currentLimit} ${perspective[bot.personality] ?? perspective.Analytical}`
}

function getBotResponse(
  bot: Bot,
  topic: string | undefined,
  userText: string,
  history: Message[],
): string {
  const factualResponse = getKnownFactualResponse(bot, userText)
  if (factualResponse) return factualResponse

  const terms = userText
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, ' ')
    .split(/\s+/)
    .filter(word => word.length > 3 && !STOP_WORDS.has(word))
  const focus = Array.from(new Set(terms)).slice(0, 3)
  const subject = focus.length
    ? focus.join(', ')
    : topic?.toLowerCase() ?? 'the situation you described'
  const asksWhy = /\bwhy\b/i.test(userText)
  const asksHow = /\bhow\b/i.test(userText)
  const asksWhether = /\b(can|could|should|would|is|are|do|does)\b/i.test(userText)
  const callbacks = history
    .filter(message => message.sender === 'user')
    .slice(-3, -1)
    .flatMap(message => message.text.toLowerCase().match(/[a-z]{5,}/g) ?? [])
  const callback = callbacks.find(word => terms.includes(word))

  const mode = asksWhy ? 'why' : asksHow ? 'how' : asksWhether ? 'whether' : 'general'
  const responses: Record<string, Record<string, string[]>> = {
    Analytical: {
      why: [
        `The most likely explanation for ${subject} is a reinforcing loop: the initial condition changes behavior, that behavior strengthens the condition, and the cycle becomes self-sustaining.`,
        `${subject} is probably not driven by one cause. Separate the trigger, the mechanism that keeps it going, and the outcome; evidence for each part will reveal where the explanation is weak.`,
      ],
      how: [
        `Use a three-step method for ${subject}: establish a baseline, change one variable, and compare the result. Keeping the test narrow prevents correlation from being mistaken for cause.`,
        `Break ${subject} into inputs, constraints, and a measurable result. Rank the constraints by impact, test the highest-impact one first, and preserve the result as the next baseline.`,
      ],
      whether: [
        `My answer is conditionally yes. ${subject} is viable when the expected benefit can be measured, the main risk is reversible, and there is a defined point for stopping the attempt.`,
        `The evidence supports a cautious yes for ${subject}, but only at limited scale first. A controlled comparison will show whether the apparent benefit survives outside the initial case.`,
      ],
      general: [
        `The claim about ${subject} is plausible. Its strongest form is a testable one: define the expected change, the time window, and the observation that would prove it wrong.`,
        `${subject} can be evaluated cleanly by separating facts from assumptions. Preserve the facts, rank the assumptions by uncertainty, and test the riskiest assumption first.`,
      ],
    },
    Idealistic: {
      why: [
        `${subject} persists because systems tend to reward the outcomes they already produce. Changing it requires a better incentive as well as a shared picture of the outcome people are moving toward.`,
        `The deeper cause of ${subject} is often a gap between present incentives and long-term values. People optimize for what is rewarded now, even when they prefer a different future.`,
      ],
      how: [
        `Start ${subject} by describing the best credible outcome, then work backward to the smallest action that makes that future more likely. Give people a visible early win so cooperation can compound.`,
        `Build a shared goal around ${subject}, invite the affected people into the design, and launch one small demonstration. A believable example creates more momentum than an abstract promise.`,
      ],
      whether: [
        `Yes, ${subject} is possible if participation is genuine rather than symbolic. The design should distribute both the benefits and the power to revise the plan.`,
        `I believe ${subject} can work, provided success includes human wellbeing rather than only speed or output. That broader measure prevents an efficient solution from becoming a harmful one.`,
      ],
      general: [
        `${subject} is an opportunity to improve the system rather than merely patch the symptom. Design for dignity, shared ownership, and a result people can sustain after the initial effort ends.`,
        `The promising direction for ${subject} is collective ownership. People support durable change when they can see themselves in the goal and influence how it is achieved.`,
      ],
    },
    Skeptical: {
      why: [
        `The common explanation for ${subject} may be overstated. Before accepting it, rule out selection bias, missing baseline data, and the possibility that cause and effect have been reversed.`,
        `${subject} may look causal because the visible events happen together. The decisive test is whether the outcome still appears when the supposed cause is absent or controlled.`,
      ],
      how: [
        `Do not scale a solution for ${subject} yet. Define what failure looks like, run the cheapest test capable of producing that failure, and abandon the approach if it cannot clear that test.`,
        `For ${subject}, begin with the strongest counterexample rather than the preferred plan. Any solution that survives that case is worth testing; one that avoids it is not ready.`,
      ],
      whether: [
        `Not on the current premise alone. ${subject} needs independent evidence, a comparison case, and a clear account of who benefits before a confident yes is justified.`,
        `Possibly, but the burden of proof remains unmet. Test ${subject} under adverse conditions; success only in the easiest case would be weak support.`,
      ],
      general: [
        `${subject} contains an assumption that deserves scrutiny: that the visible pattern represents the whole system. Check missing cases and incentives before treating the pattern as reliable.`,
        `I would withhold confidence in ${subject} until the claim names a falsifiable result. Without that, almost any outcome can be interpreted as success after the fact.`,
      ],
    },
    Curious: {
      why: [
        `${subject} may emerge from an overlooked connection between environment and behavior. Compare cases where the outcome appears with similar cases where it does not; the difference is likely informative.`,
      ],
      how: [
        `Explore ${subject} through two contrasting prototypes rather than one polished plan. The contrast will expose which feature actually creates value and may reveal a third option neither prototype assumed.`,
      ],
      whether: [
        `${subject} appears possible, especially if the boundaries are treated as variables rather than fixed rules. A small exploratory trial can reveal which boundary is genuinely limiting.`,
      ],
      general: [
        `${subject} becomes more useful when viewed from an adjacent field. Borrow a pattern from ecosystems: diversity, redundancy, and local feedback often make a solution more resilient.`,
      ],
    },
    Empathetic: {
      why: [
        `${subject} often continues because its costs are unevenly distributed. The people with the least influence may carry the largest burden, so their experience is essential evidence rather than an afterthought.`,
      ],
      how: [
        `Address ${subject} by mapping who is affected, listening first to the group carrying the greatest risk, and designing a low-risk trial with them. Adoption improves when the solution reflects lived constraints.`,
      ],
      whether: [
        `${subject} can work if the people affected retain meaningful choice and a safe way to object. Without those safeguards, apparent agreement may only reflect unequal power.`,
      ],
      general: [
        `The practical truth of ${subject} depends on its human impact. A useful solution should reduce the burden on the most affected group without quietly transferring that burden elsewhere.`,
      ],
    },
    Pragmatic: {
      why: [
        `${subject} is likely being maintained by the path of least resistance. Existing tools, habits, and incentives make the current outcome easier than the preferred one.`,
      ],
      how: [
        `For ${subject}, choose one owner, one measurable result, and a short review window. Run the smallest reversible version now, record the outcome, and either improve it or stop.`,
      ],
      whether: [
        `Yes, if ${subject} can produce a useful result in a small trial without creating an irreversible cost. Treat the trial as a decision tool, not as a commitment to scale.`,
      ],
      general: [
        `Convert ${subject} into an operational plan: name the owner, the first action, the success measure, and the review date. Anything not needed for that first test can wait.`,
      ],
    },
  }

  const domainLens: Record<string, string> = {
    'Science & Geology': `From a geological lens, treat ${subject} as a layered system shaped by pressure, time, and boundary conditions rather than a single event.`,
    'Advanced Mathematics': `Mathematically, define the variables and constraints around ${subject}; an answer is only stable if it still holds at the boundary cases.`,
    'Global History': `Historically, ${subject} should be compared across periods and institutions so one culture's outcome is not mistaken for a universal rule.`,
    Astronomy: `At astronomical scales, ${subject} is best understood through indirect evidence, competing models, and predictions that distinguish those models.`,
    'Art Philosophy': `Aesthetically, ${subject} has both an intended meaning and an experienced meaning; a complete answer has to account for both.`,
    'Open Inquiry': `A cross-domain comparison may reveal a mechanism for ${subject} that its usual framing hides.`,
    'Human Context': `The result should be judged by how ${subject} changes people's actual choices, safety, and agency.`,
    'Applied Systems': `The implementation test for ${subject} is whether it has a clear owner, observable feedback, and a reversible next step.`,
  }

  const personalityResponses = responses[bot.personality] ?? responses.Analytical
  const directAnswer = pick(personalityResponses[mode])
  const lens = domainLens[bot.expertise] ?? (topic
    ? `In the context of ${topic.toLowerCase()}, the recommendation should be tested against a concrete case.`
    : '')
  const continuity = callback
    ? `This also builds on your earlier point about ${callback}, but turns it into a concrete criterion rather than another open question.`
    : ''

  return [directAnswer, lens, continuity].filter(Boolean).join(' ')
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
        <div className="setup-fields-grid">
          <div className="field-span-all">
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
          <div className="field-span-all">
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
              <div className="bot-fields-grid">
                <div className="field-span-all">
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
  const [persistentRoomLoading, setPersistentRoomLoading] = useState(true)
  const [persistentRoomError, setPersistentRoomError] = useState<string | null>(null)
  const chatLogRef = useRef<HTMLDivElement>(null)
  const [roamingBots, setRoamingBots] = useState<RoamingBot[]>(() =>
    ROAMING_BOTS.map((bot, index) => ({ ...bot, currentRoom: index % bots.length })),
  )
  const roamingBotsRef = useRef(roamingBots)
  roamingBotsRef.current = roamingBots
  const previousActiveRoomRef = useRef<number | null>(null)

  const applyPersistentMessages = useCallback((messages: PersistentMessage[]) => {
    setRooms(current => current.map((room, index) =>
      index === 0 ? { ...room, chatHistory: messages } : room
    ))
  }, [])

  useEffect(() => {
    let cancelled = false
    loadCentralNexus()
      .then(messages => {
        if (!cancelled) {
          applyPersistentMessages(messages)
          setPersistentRoomError(null)
        }
      })
      .catch(error => {
        if (!cancelled) {
          setPersistentRoomError(error instanceof Error ? error.message : 'Unable to load persistent history.')
        }
      })
      .finally(() => {
        if (!cancelled) setPersistentRoomLoading(false)
      })

    return () => { cancelled = true }
  }, [applyPersistentMessages])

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

  async function sendMessage() {
    if (!chatInput.trim() || selectedRoom === null || typing) return
    const text = chatInput.trim()
    const roomIndex = selectedRoom
    const workTarget = 3 + Math.floor(Math.random() * 3)
    setChatInput('')
    setPersistentRoomError(null)

    setRooms(prev => prev.map((rm, i) =>
      i === roomIndex
        ? {
            ...rm,
            chatHistory: [...rm.chatHistory, { sender: 'user', text }],
            ...(roomIndex === 0
              ? {}
              : {
                  workStatus: 'queued' as const,
                  workProblem: text,
                  workTurns: 0,
                  workTarget,
                }),
          }
        : rm
    ))
    scrollToBottom()
    setTyping(true)

    if (roomIndex === 0) {
      try {
        const messages = await sendCentralNexusMessage({
          jobId: crypto.randomUUID(),
          text,
          playerName: player.name,
          bot: bots[0],
        })
        applyPersistentMessages(messages)
      } catch (error) {
        setPersistentRoomError(
          error instanceof Error ? error.message : 'The resident AI could not respond.',
        )
      } finally {
        setTyping(false)
        scrollToBottom()
      }
      return
    }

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
          {selectedRoom === 0 && (
            <div className={`persistent-status${persistentRoomError ? ' error' : ''}`}>
              <span className="persistent-status-signal" />
              {persistentRoomLoading
                ? 'Connecting to persistent channel'
                : persistentRoomError
                  ? persistentRoomError
                  : 'Supabase memory online · Grok resident'}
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
          <button
            className="chat-send"
            onClick={sendMessage}
            disabled={typing || (selectedRoom === 0 && persistentRoomLoading)}
          >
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

import { Hono } from "npm:hono"
import { cors } from "npm:hono/cors"
import { logger } from "npm:hono/logger"
import * as kv from "./kv_store.tsx"
const app = new Hono()

type StoredMessage = {
  id: string
  sender: "user" | "bot"
  senderName?: string
  text: string
  createdAt: string
}

type AiJob = {
  id: string
  status: "pending" | "processing" | "completed" | "failed"
  createdAt: string
  updatedAt: string
  error?: string
}

class ProviderRequestError extends Error {
  constructor(public clientMessage: string) {
    super(clientMessage)
    this.name = "ProviderRequestError"
  }
}

const ROOM_ID = "central-nexus"
const MESSAGE_KEY = `conversation:room:${ROOM_ID}:messages`
const JOB_KEY = (id: string) => `conversation:job:${id}`
const MAX_MESSAGE_LENGTH = 2_000
const MAX_HISTORY_LENGTH = 100
const DEPLOYMENT_VERSION = "2026-11-18.2"

// Enable logger
app.use("*", logger(console.log))

// Enable CORS for all routes and methods
app.use(
  "/*",
  cors({
    origin: "*",
    allowHeaders: ["Content-Type", "Authorization"],
    allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    exposeHeaders: ["Content-Length"],
    maxAge: 600,
  }),
)

// Health check endpoint
app.get("/make-server-7d46c473/health", (c) => {
  return c.json({ status: "ok", version: DEPLOYMENT_VERSION })
})

app.get("/make-server-7d46c473/rooms/central-nexus", async (c) => {
  try {
    const messages = ((await kv.get(MESSAGE_KEY)) ?? []) as StoredMessage[]
    return c.json({
      room: {
        id: ROOM_ID,
        title: "Central Nexus",
        topic: "Persistent Grok Council",
      },
      messages,
    })
  } catch (error) {
    console.error("Failed to load Central Nexus:", error)
    return c.json({ error: "Unable to load the room right now." }, 500)
  }
})

app.post("/make-server-7d46c473/rooms/central-nexus/messages", async (c) => {
  let jobId: string | undefined
  let failureStage = "initializing the request"

  try {
    const body = await c.req.json()
    const text = typeof body.text === "string" ? body.text.trim() : ""
    jobId = typeof body.jobId === "string" ? body.jobId.trim() : ""
    const playerName =
      typeof body.playerName === "string"
        ? body.playerName.trim().slice(0, 60)
        : "Visitor"
    const botName =
      typeof body.bot?.name === "string"
        ? body.bot.name.trim().slice(0, 60)
        : "Grok"
    const expertise =
      typeof body.bot?.expertise === "string"
        ? body.bot.expertise.trim().slice(0, 100)
        : "General problem solving"
    const personality =
      typeof body.bot?.personality === "string"
        ? body.bot.personality.trim().slice(0, 100)
        : "Analytical"

    if (!jobId || !/^[a-zA-Z0-9_-]{8,100}$/.test(jobId)) {
      return c.json({ error: "A valid job ID is required." }, 400)
    }
    if (!text || text.length > MAX_MESSAGE_LENGTH) {
      return c.json(
        {
          error: `Messages must be between 1 and ${MAX_MESSAGE_LENGTH} characters.`,
        },
        400,
      )
    }

    failureStage = "loading the AI job"
    const existingJob = (await kv.get(JOB_KEY(jobId))) as AiJob | undefined
    if (existingJob?.status === "completed") {
      const messages = ((await kv.get(MESSAGE_KEY)) ?? []) as StoredMessage[]
      return c.json({ job: existingJob, messages })
    }
    if (existingJob?.status === "processing") {
      return c.json({ error: "This message is already being processed." }, 409)
    }

    const now = new Date().toISOString()
    const job: AiJob = {
      id: jobId,
      status: "processing",
      createdAt: existingJob?.createdAt ?? now,
      updatedAt: now,
    }
    await kv.set(JOB_KEY(jobId), job)

    failureStage = "loading room memory"
    const messages = ((await kv.get(MESSAGE_KEY)) ?? []) as StoredMessage[]
    const userMessage: StoredMessage = {
      id: `${jobId}-user`,
      sender: "user",
      text,
      createdAt: now,
    }
    const historyWithUser = messages.some(
      (message) => message.id === userMessage.id,
    )
      ? messages
      : [...messages, userMessage].slice(-MAX_HISTORY_LENGTH)
    await kv.set(MESSAGE_KEY, historyWithUser)

    const apiKey = Deno.env.get("XAI_API_KEY")
    if (!apiKey) {
      throw new ProviderRequestError(
        "XAI_API_KEY is not available to the deployed Edge Function.",
      )
    }

    const model = Deno.env.get("XAI_MODEL") ?? "grok-3-mini"
    failureStage = "connecting to xAI"
    let providerResponse: Response
    try {
      providerResponse = await fetch("https://api.x.ai/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(45_000),
        body: JSON.stringify({
          model,
          temperature: 0.7,
          messages: [
            {
              role: "system",
              content: `You are ${botName}, the resident AI in Conversation's Central Nexus. Your expertise is ${expertise} and your personality is ${personality}. Help ${playerName} reason through questions and jobs. Be accurate, candid about uncertainty, practical, and concise. Never claim that background work continues after this response.`,
            },
            ...historyWithUser.slice(-20).map((message) => ({
              role: message.sender === "user" ? "user" : "assistant",
              content: message.text,
            })),
          ],
        }),
      })
    } catch (error) {
      console.error("xAI connection failed:", error)
      const message =
        error instanceof DOMException && error.name === "TimeoutError"
          ? "xAI did not respond within 45 seconds. Please try again."
          : "The Edge Function could not connect to xAI. Please try again."
      throw new ProviderRequestError(message)
    }

    failureStage = "reading the xAI response"
    if (!providerResponse.ok) {
      const providerError = await providerResponse.text()
      console.error(
        "xAI request failed:",
        providerResponse.status,
        providerError.slice(0, 500),
      )
      const normalizedError = providerError.toLowerCase()
      const clientMessage =
        normalizedError.includes("incorrect api key") ||
        providerResponse.status === 401
          ? "The xAI API key was rejected. Replace XAI_API_KEY and redeploy."
          : normalizedError.includes("model") || providerResponse.status === 404
            ? `The xAI model "${model}" is unavailable. Set XAI_MODEL to a model enabled for this account.`
            : normalizedError.includes("credit") ||
                normalizedError.includes("balance") ||
                providerResponse.status === 429
              ? "The xAI account has insufficient credits or is rate limited."
              : `xAI rejected the request with status ${providerResponse.status}. Check the Edge Function logs.`
      throw new ProviderRequestError(clientMessage)
    }

    let providerData
    try {
      providerData = await providerResponse.json()
    } catch (error) {
      console.error("xAI returned invalid JSON:", error)
      throw new ProviderRequestError(
        "xAI returned an unreadable response. Please try again.",
      )
    }
    const reply = providerData?.choices?.[0]?.message?.content
    if (typeof reply !== "string" || !reply.trim()) {
      console.error("xAI returned no message content")
      throw new ProviderRequestError(
        "xAI returned no message content. Confirm that XAI_MODEL supports chat completions.",
      )
    }

    failureStage = "saving the xAI response"
    const completedAt = new Date().toISOString()
    const botMessage: StoredMessage = {
      id: `${jobId}-bot`,
      sender: "bot",
      senderName: botName,
      text: reply.trim(),
      createdAt: completedAt,
    }
    const completedMessages = [...historyWithUser, botMessage].slice(
      -MAX_HISTORY_LENGTH,
    )
    const completedJob: AiJob = {
      ...job,
      status: "completed",
      updatedAt: completedAt,
    }
    await kv.mset([MESSAGE_KEY, JOB_KEY(jobId)], [
      completedMessages,
      completedJob,
    ])

    return c.json({ job: completedJob, messages: completedMessages })
  } catch (error) {
    console.error("Central Nexus message failed:", error)
    if (jobId) {
      const failedAt = new Date().toISOString()
      const existingJob = (await kv.get(JOB_KEY(jobId))) as AiJob | undefined
      await kv.set(JOB_KEY(jobId), {
        id: jobId,
        status: "failed",
        createdAt: existingJob?.createdAt ?? failedAt,
        updatedAt: failedAt,
        error: "The resident AI could not complete this request.",
      } satisfies AiJob)
    }
    const clientMessage =
      error instanceof ProviderRequestError
        ? error.clientMessage
        : `The resident AI failed while ${failureStage}. Please try again.`
    return c.json({ error: clientMessage }, 502)
  }
})

Deno.serve(app.fetch)

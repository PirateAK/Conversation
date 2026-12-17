import { projectId, publicAnonKey } from '../utils/supabase/info'

export interface PersistentMessage {
  id: string
  sender: 'user' | 'bot'
  senderName?: string
  text: string
  createdAt: string
}

interface BotProfile {
  name: string
  expertise: string
  personality: string
}

const apiBase = `https://${projectId}.supabase.co/functions/v1/make-server-7d46c473`

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${apiBase}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${publicAnonKey}`,
      'Content-Type': 'application/json',
      ...init?.headers,
    },
  })

  const payload = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(payload?.error ?? 'The persistent room is temporarily unavailable.')
  }
  return payload as T
}

export async function loadCentralNexus(): Promise<PersistentMessage[]> {
  const result = await request<{ messages: PersistentMessage[] }>('/rooms/central-nexus')
  return result.messages
}

export async function sendCentralNexusMessage(input: {
  jobId: string
  text: string
  playerName: string
  bot: BotProfile
}): Promise<PersistentMessage[]> {
  const result = await request<{ messages: PersistentMessage[] }>('/rooms/central-nexus/messages', {
    method: 'POST',
    body: JSON.stringify(input),
  })
  return result.messages
}

# Conversation AI Bot Solution

## Current decision

Use Grok through the xAI API as the first real AI provider for Conversation.
Keep the backend provider-agnostic so OpenAI or another model can be added later
without rebuilding the chat system.

## Planned architecture

1. The React client sends a room message to a Supabase Edge Function.
2. The Edge Function loads the room, recent message history, and bot profile.
3. The function calls the xAI API using a server-side `XAI_API_KEY` secret.
4. AI job state and both sides of the conversation are persisted in Supabase.
5. The client reads the persisted result and updates the room chat.

The xAI API key must never be included in client code or committed to Git.

## Bot behavior

One Grok model can power multiple agents by giving each agent a distinct system
prompt and room context:

- **Lyra:** curious and exploratory
- **Morrow:** empathetic and human-centered
- **Kite:** pragmatic and action-oriented
- **Council bots:** configured expertise and personality from the setup flow

## Reliability requirements

The AI job workflow should support:

- `pending`, `processing`, `completed`, and `failed` states
- Idempotency to prevent duplicate replies
- Retry handling with a bounded attempt count
- Persisted user and assistant messages
- Server-side validation and rate limiting
- Useful client-visible failure states without exposing provider details

## Resume checklist

When development resumes:

1. Connect the Figma Make project to Supabase.
2. Create or confirm the rooms, messages, and AI jobs data model.
3. Add `XAI_API_KEY` using Supabase's secure secret flow.
4. Confirm an available Grok model in the xAI developer console.
5. Implement the provider interface and xAI adapter in a Supabase Edge Function.
6. Connect one persistent room before expanding AI to every room.

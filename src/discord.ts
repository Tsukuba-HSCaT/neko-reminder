import nacl from "tweetnacl";

export const DISCORD_API_BASE = "https://discord.com/api/v10";

export const InteractionType = {
  Ping: 1,
  ApplicationCommand: 2,
  MessageComponent: 3
} as const;

export const InteractionResponseType = {
  Pong: 1,
  ChannelMessageWithSource: 4,
  DeferredChannelMessageWithSource: 5
} as const;

export const MessageFlags = {
  Ephemeral: 1 << 6
} as const;

export interface DiscordUser {
  id: string;
  username: string;
  global_name?: string | null;
}

export interface DiscordPollAnswer {
  answer_id: number;
  poll_media: {
    text?: string;
  };
}

export interface DiscordPoll {
  question?: {
    text?: string;
  };
  answers?: DiscordPollAnswer[];
}

export interface DiscordMessage {
  id: string;
  channel_id: string;
  guild_id?: string;
  content?: string;
  poll?: DiscordPoll;
}

export interface DiscordInteraction {
  id: string;
  application_id: string;
  token: string;
  type: number;
  guild_id?: string;
  channel_id?: string;
  member?: {
    user?: DiscordUser;
  };
  user?: DiscordUser;
  data?: {
    id?: string;
    name?: string;
    type?: number;
    custom_id?: string;
    target_id?: string;
    options?: Array<{
      name: string;
      value: string | number | boolean;
    }>;
    resolved?: {
      messages?: Record<string, DiscordMessage>;
    };
  };
}

export class DiscordApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: string
  ) {
    super(message);
  }
}

export async function verifyDiscordRequest(request: Request, publicKey: string): Promise<string | null> {
  const signature = request.headers.get("X-Signature-Ed25519");
  const timestamp = request.headers.get("X-Signature-Timestamp");
  const body = await request.text();

  if (!signature || !timestamp) {
    return null;
  }

  const verified = nacl.sign.detached.verify(
    new TextEncoder().encode(timestamp + body),
    hexToUint8Array(signature),
    hexToUint8Array(publicKey)
  );

  return verified ? body : null;
}

export function jsonResponse(value: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(value), {
    ...init,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...init?.headers
    }
  });
}

export async function discordApi<T>(
  env: Env,
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const response = await fetch(`${DISCORD_API_BASE}${path}`, {
    ...init,
    headers: {
      authorization: `Bot ${env.DISCORD_BOT_TOKEN}`,
      "content-type": "application/json",
      ...init.headers
    }
  });

  const text = await response.text();
  if (!response.ok) {
    throw new DiscordApiError(`Discord API request failed: ${response.status}`, response.status, text);
  }

  return text ? (JSON.parse(text) as T) : (undefined as T);
}

export async function editOriginalInteractionResponse(
  env: Env,
  interaction: DiscordInteraction,
  content: string
): Promise<void> {
  await fetch(`${DISCORD_API_BASE}/webhooks/${interaction.application_id}/${interaction.token}/messages/@original`, {
    method: "PATCH",
    headers: {
      "content-type": "application/json"
    },
    body: JSON.stringify({
      content,
      allowed_mentions: { parse: [] }
    })
  });
}

export async function fetchMessage(env: Env, channelId: string, messageId: string): Promise<DiscordMessage> {
  return discordApi<DiscordMessage>(env, `/channels/${channelId}/messages/${messageId}`);
}

export async function fetchPollAnswerVoters(
  env: Env,
  channelId: string,
  messageId: string,
  answerId: number
): Promise<DiscordUser[]> {
  const users: DiscordUser[] = [];
  let after: string | undefined;

  for (;;) {
    const params = new URLSearchParams({ limit: "100" });
    if (after) {
      params.set("after", after);
    }

    const page = await discordApi<{ users: DiscordUser[] }>(
      env,
      `/channels/${channelId}/polls/${messageId}/answers/${answerId}?${params.toString()}`
    );

    users.push(...page.users);
    if (page.users.length < 100) {
      return users;
    }
    after = page.users[page.users.length - 1]?.id;
    if (!after) {
      return users;
    }
  }
}

export async function sendChannelMessage(
  env: Env,
  channelId: string,
  payload: Record<string, unknown>
): Promise<DiscordMessage> {
  return discordApi<DiscordMessage>(env, `/channels/${channelId}/messages`, {
    method: "POST",
    body: JSON.stringify(payload)
  });
}

export async function patchChannelMessage(
  env: Env,
  channelId: string,
  messageId: string,
  payload: Record<string, unknown>
): Promise<void> {
  await discordApi(env, `/channels/${channelId}/messages/${messageId}`, {
    method: "PATCH",
    body: JSON.stringify(payload)
  });
}

export function interactionUser(interaction: DiscordInteraction): DiscordUser | null {
  return interaction.member?.user ?? interaction.user ?? null;
}

function hexToUint8Array(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) {
    throw new Error("Invalid hex string");
  }

  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

import {
  DiscordInteraction,
  DiscordMessage,
  DiscordUser,
  InteractionResponseType,
  InteractionType,
  MessageFlags,
  editOriginalInteractionResponse,
  fetchMessage,
  fetchPollAnswerVoters,
  interactionUser,
  jsonResponse,
  patchChannelMessage,
  sendChannelMessage,
  verifyDiscordRequest
} from "./discord";
import { DateOverrides, getZonedParts, localDateString, parseCareDate } from "./date";

const REGISTER_MESSAGE_COMMAND = "猫リマインダー登録";
const REGISTER_SLASH_COMMAND = "neko-register";
const DONE_COMMAND = "neko-done";
const LIST_COMMAND = "neko-list";
const DONE_CUSTOM_ID_PREFIX = "done:";

interface ReminderDateRow {
  id: string;
  registration_id: string;
  guild_id: string | null;
  channel_id: string;
  message_id: string;
  answer_id: number;
  answer_text: string;
  care_date: string;
  morning_message_id: string | null;
  morning_sent_at: string | null;
  evening_message_id: string | null;
  evening_sent_at: string | null;
  completed_at: string | null;
  completed_by: string | null;
}

interface ReminderVoterRow {
  user_id: string;
  username: string;
  global_name: string | null;
}

interface RegisterResult {
  question: string;
  registered: Array<{
    answerText: string;
    careDate: string;
    voters: DiscordUser[];
  }>;
  skipped: Array<{
    answerText: string;
    reason: string;
  }>;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return new Response("neko-reminder is running");
    }

    if (request.method === "POST" && url.pathname === "/interactions") {
      return handleInteraction(request, env, ctx);
    }

    if (request.method === "POST" && url.pathname === "/debug/run-schedule") {
      const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
      if (!env.DEBUG_TOKEN || token !== env.DEBUG_TOKEN) {
        return new Response("Not found", { status: 404 });
      }
      const result = await runSchedule(env, new Date());
      return jsonResponse(result);
    }

    return new Response("Not found", { status: 404 });
  },

  async scheduled(_event: ScheduledEvent, env: Env, _ctx: ExecutionContext): Promise<void> {
    await runSchedule(env, new Date());
  }
};

async function handleInteraction(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const body = await verifyDiscordRequest(request, env.DISCORD_PUBLIC_KEY);
  if (body === null) {
    return new Response("Bad request signature", { status: 401 });
  }

  const interaction = JSON.parse(body) as DiscordInteraction;
  if (env.DISCORD_ALLOWED_GUILD_ID && interaction.guild_id !== env.DISCORD_ALLOWED_GUILD_ID) {
    return jsonResponse({
      type: InteractionResponseType.ChannelMessageWithSource,
      data: {
        content: "このサーバーでは使えない設定になっています。",
        flags: MessageFlags.Ephemeral
      }
    });
  }

  if (interaction.type === InteractionType.Ping) {
    return jsonResponse({ type: InteractionResponseType.Pong });
  }

  if (
    interaction.type === InteractionType.ApplicationCommand ||
    interaction.type === InteractionType.MessageComponent
  ) {
    ctx.waitUntil(handleDeferredInteraction(env, interaction));
    return jsonResponse({
      type: InteractionResponseType.DeferredChannelMessageWithSource,
      data: {
        flags: MessageFlags.Ephemeral
      }
    });
  }

  return jsonResponse({
    type: InteractionResponseType.ChannelMessageWithSource,
    data: {
      content: "未対応の操作です。",
      flags: MessageFlags.Ephemeral
    }
  });
}

async function handleDeferredInteraction(env: Env, interaction: DiscordInteraction): Promise<void> {
  try {
    if (interaction.type === InteractionType.MessageComponent) {
      await handleDoneButton(env, interaction);
      return;
    }

    const commandName = interaction.data?.name;
    if (commandName === REGISTER_MESSAGE_COMMAND) {
      await handleMessageRegisterCommand(env, interaction);
      return;
    }

    if (commandName === REGISTER_SLASH_COMMAND) {
      await handleSlashRegisterCommand(env, interaction);
      return;
    }

    if (commandName === DONE_COMMAND) {
      await handleDoneCommand(env, interaction);
      return;
    }

    if (commandName === LIST_COMMAND) {
      await handleListCommand(env, interaction);
      return;
    }

    await editOriginalInteractionResponse(env, interaction, "知らないコマンドです。");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await editOriginalInteractionResponse(env, interaction, `失敗しました: ${message}`);
  }
}

async function handleMessageRegisterCommand(env: Env, interaction: DiscordInteraction): Promise<void> {
  const targetId = interaction.data?.target_id;
  const message = targetId ? interaction.data?.resolved?.messages?.[targetId] : undefined;
  if (!message) {
    throw new Error("対象メッセージを取得できませんでした。");
  }

  const result = await registerPollMessage(env, interaction, message, {});
  await editOriginalInteractionResponse(env, interaction, formatRegisterResult(result));
}

async function handleSlashRegisterCommand(env: Env, interaction: DiscordInteraction): Promise<void> {
  const options = Object.fromEntries(
    interaction.data?.options?.map((option) => [option.name, option.value]) ?? []
  );
  const messageUrl = typeof options.message_url === "string" ? options.message_url : undefined;
  if (!messageUrl) {
    throw new Error("message_url を指定してください。");
  }

  const parsed = parseDiscordMessageUrl(messageUrl);
  if (!parsed) {
    throw new Error("Discord メッセージ URL を読み取れませんでした。");
  }

  const message = await fetchMessage(env, parsed.channelId, parsed.messageId);
  const result = await registerPollMessage(env, interaction, message, {
    year: numberOption(options.year),
    month: numberOption(options.month)
  });
  await editOriginalInteractionResponse(env, interaction, formatRegisterResult(result));
}

async function registerPollMessage(
  env: Env,
  interaction: DiscordInteraction,
  message: DiscordMessage,
  overrides: DateOverrides
): Promise<RegisterResult> {
  const user = interactionUser(interaction);
  if (!user) {
    throw new Error("実行ユーザーを取得できませんでした。");
  }

  if (!message.poll?.answers?.length) {
    throw new Error(
      "このメッセージから投票を読めませんでした。Bot の Message Content Intent が有効か確認してください。"
    );
  }

  const question = message.poll.question?.text?.trim() || "Discord poll";
  const now = new Date();
  const nowIso = now.toISOString();
  const timeZone = env.TIMEZONE || "Asia/Tokyo";
  const registrationId = `${message.channel_id}:${message.id}`;

  await env.DB.prepare(
    `INSERT INTO poll_registrations
      (id, guild_id, channel_id, message_id, question, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
      question = excluded.question,
      updated_at = excluded.updated_at`
  )
    .bind(
      registrationId,
      interaction.guild_id ?? message.guild_id ?? null,
      message.channel_id,
      message.id,
      question,
      user.id,
      nowIso,
      nowIso
    )
    .run();

  const registered: RegisterResult["registered"] = [];
  const skipped: RegisterResult["skipped"] = [];

  for (const answer of message.poll.answers) {
    const answerText = answer.poll_media?.text?.trim() || `answer ${answer.answer_id}`;
    const careDate = parseCareDate(answerText, question, now, timeZone, overrides);
    if (!careDate) {
      skipped.push({ answerText, reason: "日付として読めませんでした" });
      continue;
    }

    const reminderId = `${message.channel_id}:${message.id}:${answer.answer_id}`;
    const voters = await fetchPollAnswerVoters(env, message.channel_id, message.id, answer.answer_id);

    await env.DB.prepare(
      `INSERT INTO reminder_dates
        (id, registration_id, guild_id, channel_id, message_id, answer_id, answer_text, care_date, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
        answer_text = excluded.answer_text,
        care_date = excluded.care_date,
        updated_at = excluded.updated_at`
    )
      .bind(
        reminderId,
        registrationId,
        interaction.guild_id ?? message.guild_id ?? null,
        message.channel_id,
        message.id,
        answer.answer_id,
        answerText,
        careDate.date,
        nowIso,
        nowIso
      )
      .run();

    await env.DB.prepare("DELETE FROM reminder_voters WHERE reminder_id = ?").bind(reminderId).run();
    if (voters.length > 0) {
      const statements = voters.map((voter) =>
        env.DB.prepare(
          `INSERT INTO reminder_voters
            (reminder_id, user_id, username, global_name, created_at)
           VALUES (?, ?, ?, ?, ?)`
        ).bind(reminderId, voter.id, voter.username, voter.global_name ?? null, nowIso)
      );
      await env.DB.batch(statements);
    }

    registered.push({
      answerText,
      careDate: careDate.date,
      voters
    });
  }

  return {
    question,
    registered,
    skipped
  };
}

async function handleDoneCommand(env: Env, interaction: DiscordInteraction): Promise<void> {
  const user = interactionUser(interaction);
  if (!user) {
    throw new Error("実行ユーザーを取得できませんでした。");
  }

  const result = await completeTodayForUser(env, {
    guildId: interaction.guild_id,
    channelId: interaction.channel_id,
    userId: user.id
  });
  await editOriginalInteractionResponse(env, interaction, result);
}

async function handleDoneButton(env: Env, interaction: DiscordInteraction): Promise<void> {
  const customId = interaction.data?.custom_id;
  if (!customId?.startsWith(DONE_CUSTOM_ID_PREFIX)) {
    await editOriginalInteractionResponse(env, interaction, "未対応のボタンです。");
    return;
  }

  const user = interactionUser(interaction);
  if (!user) {
    throw new Error("実行ユーザーを取得できませんでした。");
  }

  const reminderId = customId.slice(DONE_CUSTOM_ID_PREFIX.length);
  const result = await completeReminderForUser(env, reminderId, user.id);
  await editOriginalInteractionResponse(env, interaction, result);
}

async function completeTodayForUser(
  env: Env,
  input: { guildId?: string; channelId?: string; userId: string }
): Promise<string> {
  const today = localDateString(new Date(), env.TIMEZONE || "Asia/Tokyo");
  const due = await env.DB.prepare(
    `SELECT rd.*
     FROM reminder_dates rd
     JOIN reminder_voters rv ON rv.reminder_id = rd.id
     WHERE rd.care_date = ?
       AND rd.completed_at IS NULL
       AND rv.user_id = ?
       AND (? IS NULL OR rd.guild_id = ?)
       AND (? IS NULL OR rd.channel_id = ?)`
  )
    .bind(today, input.userId, input.guildId ?? null, input.guildId ?? null, input.channelId ?? null, input.channelId ?? null)
    .all<ReminderDateRow>();

  if (due.results.length === 0) {
    return "今日このチャンネルで、あなたが担当として未完了になっているお世話は見つかりませんでした。";
  }

  const nowIso = new Date().toISOString();
  await env.DB.batch(
    due.results.map((row) =>
      env.DB.prepare(
        "UPDATE reminder_dates SET completed_at = ?, completed_by = ?, updated_at = ? WHERE id = ?"
      ).bind(nowIso, input.userId, nowIso, row.id)
    )
  );

  await Promise.all(due.results.map((row) => disableDoneButton(env, row)));

  const labels = due.results.map((row) => `${row.care_date} ${row.answer_text}`).join(" / ");
  return `完了にしました。ありがとう！ (${labels})`;
}

async function completeReminderForUser(env: Env, reminderId: string, userId: string): Promise<string> {
  const row = await env.DB.prepare("SELECT * FROM reminder_dates WHERE id = ?")
    .bind(reminderId)
    .first<ReminderDateRow>();
  if (!row) {
    return "このリマインドは見つかりませんでした。";
  }
  if (row.completed_at) {
    return "このお世話はもう完了になっています。";
  }

  const voter = await env.DB.prepare(
    "SELECT user_id FROM reminder_voters WHERE reminder_id = ? AND user_id = ?"
  )
    .bind(reminderId, userId)
    .first<{ user_id: string }>();
  if (!voter) {
    return "担当として登録されている人だけが完了にできます。";
  }

  const nowIso = new Date().toISOString();
  await env.DB.prepare(
    "UPDATE reminder_dates SET completed_at = ?, completed_by = ?, updated_at = ? WHERE id = ?"
  )
    .bind(nowIso, userId, nowIso, reminderId)
    .run();

  await disableDoneButton(env, row);
  return `完了にしました。ありがとう！ (${row.care_date} ${row.answer_text})`;
}

async function handleListCommand(env: Env, interaction: DiscordInteraction): Promise<void> {
  const today = localDateString(new Date(), env.TIMEZONE || "Asia/Tokyo");
  const rows = await env.DB.prepare(
    `SELECT *
     FROM reminder_dates
     WHERE care_date >= ?
       AND (? IS NULL OR guild_id = ?)
       AND (? IS NULL OR channel_id = ?)
     ORDER BY care_date ASC, answer_id ASC
     LIMIT 10`
  )
    .bind(today, interaction.guild_id ?? null, interaction.guild_id ?? null, interaction.channel_id ?? null, interaction.channel_id ?? null)
    .all<ReminderDateRow>();

  if (rows.results.length === 0) {
    await editOriginalInteractionResponse(env, interaction, "今後のリマインドはこのチャンネルにありません。");
    return;
  }

  const lines = await Promise.all(
    rows.results.map(async (row) => {
      const voters = await getReminderVoters(env, row.id);
      const mentions = voters.length > 0 ? voters.map((voter) => mention(voter.user_id)).join(" ") : "投票者なし";
      const status = row.completed_at ? `完了: ${mention(row.completed_by || "")}` : "未完了";
      return `${row.care_date} (${row.answer_text}) ${mentions} - ${status}`;
    })
  );

  await editOriginalInteractionResponse(env, interaction, lines.join("\n"));
}

async function runSchedule(env: Env, now: Date): Promise<{ morning: number; evening: number }> {
  const timeZone = env.TIMEZONE || "Asia/Tokyo";
  const parts = getZonedParts(now, timeZone);
  const today = localDateString(now, timeZone);
  let morning = 0;
  let evening = 0;

  if (parts.hour >= 10) {
    const rows = await env.DB.prepare(
      `SELECT * FROM reminder_dates
       WHERE care_date = ?
         AND morning_sent_at IS NULL
       ORDER BY channel_id ASC, answer_id ASC`
    )
      .bind(today)
      .all<ReminderDateRow>();

    for (const row of rows.results) {
      await sendMorningReminder(env, row, now);
      morning += 1;
    }
  }

  if (parts.hour >= 18) {
    const rows = await env.DB.prepare(
      `SELECT * FROM reminder_dates
       WHERE care_date = ?
         AND completed_at IS NULL
         AND evening_sent_at IS NULL
       ORDER BY channel_id ASC, answer_id ASC`
    )
      .bind(today)
      .all<ReminderDateRow>();

    for (const row of rows.results) {
      await sendEveningReminder(env, row, now);
      evening += 1;
    }
  }

  return { morning, evening };
}

async function sendMorningReminder(env: Env, row: ReminderDateRow, now: Date): Promise<void> {
  const voters = await getReminderVoters(env, row.id);
  const userMentions = voters.map((voter) => mention(voter.user_id));
  const content =
    userMentions.length > 0
      ? `今日のお世話は ${userMentions.join(" ")} です。\n完了したら /${DONE_COMMAND} か下のボタンで教えてください。`
      : `今日のお世話 (${row.answer_text}) は投票者が見つかりませんでした。`;

  const message = await sendChannelMessage(env, row.channel_id, {
    content,
    allowed_mentions: { users: voters.map((voter) => voter.user_id) },
    message_reference: messageReference(row),
    components: [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 3,
            label: "完了",
            custom_id: `${DONE_CUSTOM_ID_PREFIX}${row.id}`,
            disabled: voters.length === 0
          }
        ]
      }
    ]
  });

  await env.DB.prepare(
    "UPDATE reminder_dates SET morning_sent_at = ?, morning_message_id = ?, updated_at = ? WHERE id = ?"
  )
    .bind(now.toISOString(), message.id, now.toISOString(), row.id)
    .run();
}

async function sendEveningReminder(env: Env, row: ReminderDateRow, now: Date): Promise<void> {
  const voters = await getReminderVoters(env, row.id);
  const userMentions = voters.map((voter) => mention(voter.user_id));
  const content =
    userMentions.length > 0
      ? `${userMentions.join(" ")} 今日のお世話がまだ完了になっていません。完了したら /${DONE_COMMAND} か朝のメッセージのボタンで教えてください。`
      : `今日のお世話 (${row.answer_text}) が未完了ですが、投票者が見つかりませんでした。`;

  const message = await sendChannelMessage(env, row.channel_id, {
    content,
    allowed_mentions: { users: voters.map((voter) => voter.user_id) },
    message_reference: messageReference(row)
  });

  await env.DB.prepare(
    "UPDATE reminder_dates SET evening_sent_at = ?, evening_message_id = ?, updated_at = ? WHERE id = ?"
  )
    .bind(now.toISOString(), message.id, now.toISOString(), row.id)
    .run();
}

async function disableDoneButton(env: Env, row: ReminderDateRow): Promise<void> {
  if (!row.morning_message_id) {
    return;
  }

  await patchChannelMessage(env, row.channel_id, row.morning_message_id, {
    components: [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 3,
            label: "完了済み",
            custom_id: `${DONE_CUSTOM_ID_PREFIX}${row.id}`,
            disabled: true
          }
        ]
      }
    ]
  });
}

async function getReminderVoters(env: Env, reminderId: string): Promise<ReminderVoterRow[]> {
  const rows = await env.DB.prepare(
    "SELECT user_id, username, global_name FROM reminder_voters WHERE reminder_id = ? ORDER BY user_id ASC"
  )
    .bind(reminderId)
    .all<ReminderVoterRow>();
  return rows.results;
}

function formatRegisterResult(result: RegisterResult): string {
  const lines = [`登録しました: ${result.question}`];

  for (const row of result.registered) {
    const voters =
      row.voters.length > 0 ? row.voters.map((voter) => mention(voter.id)).join(" ") : "投票者なし";
    lines.push(`${row.careDate} (${row.answerText}) -> ${voters}`);
  }

  for (const row of result.skipped) {
    lines.push(`スキップ: ${row.answerText} (${row.reason})`);
  }

  return lines.join("\n").slice(0, 1900);
}

function parseDiscordMessageUrl(value: string): { guildId: string; channelId: string; messageId: string } | null {
  const match = value.match(/discord(?:app)?\.com\/channels\/([^/]+)\/(\d+)\/(\d+)/);
  if (!match) {
    return null;
  }

  return {
    guildId: match[1],
    channelId: match[2],
    messageId: match[3]
  };
}

function numberOption(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function mention(userId: string): string {
  return userId ? `<@${userId}>` : "不明";
}

function messageReference(row: ReminderDateRow): Record<string, string | boolean> {
  return {
    channel_id: row.channel_id,
    message_id: row.message_id,
    fail_if_not_exists: false,
    ...(row.guild_id ? { guild_id: row.guild_id } : {})
  };
}

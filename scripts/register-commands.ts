const DISCORD_API_BASE = "https://discord.com/api/v10";

declare const process: {
  env: Record<string, string | undefined>;
};

const applicationId = process.env.DISCORD_APPLICATION_ID;
const botToken = process.env.DISCORD_BOT_TOKEN;
const guildId = process.env.DISCORD_GUILD_ID;

if (!applicationId || !botToken) {
  throw new Error("DISCORD_APPLICATION_ID and DISCORD_BOT_TOKEN are required.");
}

const commands = [
  {
    name: "猫リマインダー登録",
    type: 3
  },
  {
    name: "neko-register",
    description: "Discord poll message URLから猫お世話リマインドを登録します",
    type: 1,
    options: [
      {
        name: "message_url",
        description: "Discord poll message URL",
        type: 3,
        required: true
      },
      {
        name: "year",
        description: "年を明示したいときだけ指定します",
        type: 4,
        required: false,
        min_value: 2024,
        max_value: 2100
      },
      {
        name: "month",
        description: "月を明示したいときだけ指定します",
        type: 4,
        required: false,
        min_value: 1,
        max_value: 12
      }
    ]
  },
  {
    name: "neko-done",
    description: "今日のお世話を完了にします",
    type: 1
  },
  {
    name: "neko-list",
    description: "このチャンネルの今後の猫お世話リマインドを表示します",
    type: 1
  }
];

const path = guildId
  ? `/applications/${applicationId}/guilds/${guildId}/commands`
  : `/applications/${applicationId}/commands`;

const response = await fetch(`${DISCORD_API_BASE}${path}`, {
  method: "PUT",
  headers: {
    authorization: `Bot ${botToken}`,
    "content-type": "application/json"
  },
  body: JSON.stringify(commands)
});

const body = await response.text();
if (!response.ok) {
  throw new Error(`Command registration failed: ${response.status} ${body}`);
}

console.log(`Registered ${commands.length} commands ${guildId ? `for guild ${guildId}` : "globally"}.`);

export {};

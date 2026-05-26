interface Env {
  DB: D1Database;
  DISCORD_APPLICATION_ID: string;
  DISCORD_PUBLIC_KEY: string;
  DISCORD_BOT_TOKEN: string;
  DISCORD_ALLOWED_GUILD_ID?: string;
  DEBUG_TOKEN?: string;
  TIMEZONE?: string;
}

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client, Events, GatewayIntentBits, MessageFlags, OAuth2Scopes, Partials } from 'discord.js';
import { commands, components, features, jobs } from './features/index.js';
import { BOT_PERMISSIONS } from './lib/layout.js';
import { UserError, hidden } from './lib/util.js';

const envFile = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);
if (!process.env.DISCORD_TOKEN) {
  console.error('The bot token is missing. Add it to the .env file after DISCORD_TOKEN=.');
  process.exit(1);
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
  partials: [Partials.Message], // sonst fehlen Löschmeldungen zu Nachrichten von vor dem Start
  allowedMentions: { parse: [] },
});

async function prepareGuild(guild) {
  await guild.commands.set([...commands.values()].map(c => c.data.toJSON()))
    .catch(err => console.error(`Commands on ${guild.name}:`, err.message));
  for (const f of features) await f.ready?.(guild).catch(err => console.error(`Startup on ${guild.name}:`, err.message));
}

client.once(Events.ClientReady, async () => {
  console.log(`Logged in as ${client.user.tag}`);
  console.log(`Invite link: ${client.generateInvite({ scopes: [OAuth2Scopes.Bot, OAuth2Scopes.ApplicationsCommands], permissions: BOT_PERMISSIONS })}`);
  for (const guild of client.guilds.cache.values()) await prepareGuild(guild);
  for (const job of jobs) {
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try { await job.run(client); } catch (err) { console.error(`${job.name}:`, err.message); } finally { busy = false; }
    };
    tick();
    setInterval(tick, job.every);
  }
  console.log('Ready.');
});

client.on(Events.GuildCreate, prepareGuild);

for (const f of features) {
  for (const [event, handler] of Object.entries(f.events ?? {})) {
    client.on(event, (...args) => handler(...args).catch(err => console.error(`${event}:`, err)));
  }
}

client.on(Events.InteractionCreate, async i => {
  if (!i.inCachedGuild()) {
    if (i.isRepliable()) await i.reply(hidden('This only works on a server.')).catch(() => {});
    return;
  }
  try {
    if (i.isChatInputCommand()) {
      const command = commands.get(i.commandName);
      if (!command) return;
      // Discord prüft das auch, aber Server können die Vorgabe lockern: Team-Befehle bleiben Team-Befehle
      const needed = command.data.default_member_permissions;
      if (needed && !i.memberPermissions.has(BigInt(needed))) throw new UserError('You are not allowed to do that.');
      if (command.defer !== false) await i.deferReply({ flags: command.ephemeral ? MessageFlags.Ephemeral : undefined });
      await command.execute(i);
    } else if (i.isButton() || i.isModalSubmit()) {
      const [name, ...args] = i.customId.split(':');
      await components.get(name)?.(i, ...args);
    }
  } catch (err) {
    if (!(err instanceof UserError)) console.error(i.commandName ?? i.customId, err);
    const text = err instanceof UserError ? err.message
      : err.code === 50013 || err.code === 50001 ? 'I am missing permissions for that.Check my role and its position in the role list.'
        : 'Something went wrong. Please try again in a moment.';
    await (i.deferred || i.replied ? i.editReply({ content: text }) : i.reply(hidden(text))).catch(() => {});
  }
});

client.on(Events.Error, err => console.error('Discord:', err.message));
process.on('unhandledRejection', err => console.error('Unexpected error:', err));

client.login(process.env.DISCORD_TOKEN).catch(err => {
  console.error(/disallowed intents/i.test(err.message)
    ? 'Enable "Server Members Intent" and "Message Content Intent" under "Bot" in the Developer Portal.'
    : `Login failed: ${err.message}`);
  process.exit(1);
});

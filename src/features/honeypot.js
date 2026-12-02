import { ChannelType, PermissionFlagsBits as P, SlashCommandBuilder } from 'discord.js';
import { getSetting, setSetting } from '../db.js';
import { HONEYPOT_NAME } from '../lib/layout.js';
import { embed, show, isStaff, modlog } from '../lib/util.js';
import { softban } from './moderation.js';

const pending = new Map();
const busy = new Set();

/** Gibt den Honeypot-Kanal zurück und legt ihn an, falls er fehlt. */
export function ensureHoneypot(guild, parent) {
  if (!pending.has(guild.id)) pending.set(guild.id, create(guild, parent).finally(() => pending.delete(guild.id)));
  return pending.get(guild.id);
}

async function create(guild, parent) {
  const channels = await guild.channels.fetch();
  const known = channels.get(getSetting(guild.id, 'ch_honeypot'))
    ?? channels.find(c => c?.type === ChannelType.GuildText && c.name === HONEYPOT_NAME);
  if (known) {
    setSetting(guild.id, 'ch_honeypot', known.id);
    return { channel: known, created: false };
  }
  const channel = await guild.channels.create({
    name: HONEYPOT_NAME,
    type: ChannelType.GuildText,
    parent: parent?.id,
    topic: 'Trap for spam bots. Anyone who writes here is removed automatically.',
    reason: 'Honeypot was missing',
    permissionOverwrites: [
      { id: guild.roles.everyone.id, allow: [P.ViewChannel, P.SendMessages], deny: [P.CreatePublicThreads, P.CreatePrivateThreads] },
      { id: guild.client.user.id, allow: [P.ViewChannel, P.SendMessages] },
    ],
  });
  setSetting(guild.id, 'ch_honeypot', channel.id);
  await channel.send(show(embed('⚠️ Do NOT write here',
    'This channel is a trap for spam bots and hacked accounts.\n**Anyone who sends a message here is removed from the server automatically.**').setColor(0xd93025)));
  return { channel, created: true };
}

async function onMessage(message) {
  const { guild, member, author } = message;
  if (!guild || author.bot || message.webhookId || message.system) return;
  if (message.channelId !== getSetting(guild.id, 'ch_honeypot') || getSetting(guild.id, 'honeypot') === 'aus') return;
  if (author.id === guild.ownerId || isStaff(member)) return;
  const key = `${guild.id}:${author.id}`;
  if (busy.has(key)) return;
  busy.add(key);
  try {
    const mode = getSetting(guild.id, 'honeypot') ?? 'softban';
    if (mode === 'ban') await guild.members.ban(author.id, { deleteMessageSeconds: 86_400, reason: 'Honeypot' });
    else await softban(guild, author.id, 'Honeypot');
    await modlog(guild, '🍯 Honeypot triggered', `${author} (${author.id}) → ${mode}`);
  } catch (err) {
    console.error('Honeypot:', err.message);
    await message.delete().catch(() => {});
    await modlog(guild, '🍯 Honeypot: action failed', `${author} (${author.id}) please check. ${err.message}`);
  } finally {
    busy.delete(key);
  }
}

export default {
  commands: [{
    ephemeral: true,
    data: new SlashCommandBuilder().setName('honeypot').setDescription('Configures the spam trap').setDefaultMemberPermissions(P.ManageGuild)
      .addStringOption(o => o.setName('mode').setDescription('What happens to people who write there?').setRequired(true).addChoices(
        { name: 'Softban (default, may rejoin)', value: 'softban' },
        { name: 'Ban (permanent)', value: 'ban' },
        { name: 'Off', value: 'aus' },
      )),
    async execute(i) {
      const mode = i.options.getString('mode');
      setSetting(i.guildId, 'honeypot', mode);
      if (mode === 'aus') return i.editReply('Honeypot is off. You can delete the channel.');
      const { channel, created } = await ensureHoneypot(i.guild);
      await i.editReply(`Honeypot active (${mode}): ${channel}${created ? ', newly created' : ''}`);
    },
  }],
  events: { messageCreate: onMessage },
  async ready(guild) {
    if (getSetting(guild.id, 'honeypot') !== 'aus') await ensureHoneypot(guild);
  },
};

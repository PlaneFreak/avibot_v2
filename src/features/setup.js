import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, MessageFlags, ModalBuilder,
  PermissionFlagsBits as P, SlashCommandBuilder, TextInputBuilder, TextInputStyle,
} from 'discord.js';
import { getSetting, run, setSetting } from '../db.js';
import { createLimiter, verifyPassword } from '../lib/password.js';
import { BOT_PERMISSIONS, CATEGORIES, INTERESTS, MOD_ROLE, RANKS, RULES, VERIFIED_ROLE } from '../lib/layout.js';
import { UserError, embed, show, hidden, modlog } from '../lib/util.js';
import { ensureHoneypot } from './honeypot.js';
import { enableAutomod } from './moderation.js';

const limiter = createLimiter();
const running = new Set();

const DANGEROUS = [
  P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.ManageMessages, P.ManageWebhooks,
  P.KickMembers, P.BanMembers, P.ModerateMembers, P.MentionEveryone, P.ManageNicknames, P.ManageThreads, P.ManageEvents,
];
/** Rollen mit Team-Rechten dürfen nie automatisch oder per Knopf vergeben werden. */
export const isHarmless = role => !role.permissions.any(DANGEROUS);

async function ensureRole(guild, def, count) {
  const known = guild.roles.cache.get(getSetting(guild.id, def.key));
  // Nur harmlose gleichnamige Rollen übernehmen, die Mod-Rolle immer frisch anlegen
  const role = known ?? (def.permissions ? null : guild.roles.cache.find(r => r.name === def.name && !r.managed && isHarmless(r)));
  if (role) {
    setSetting(guild.id, def.key, role.id);
    return role;
  }
  const created = await guild.roles.create({
    name: def.name, colors: { primaryColor: def.color ?? 0 }, hoist: def.hoist ?? false, permissions: def.permissions ?? [], reason: 'AviBot setup',
  });
  setSetting(guild.id, def.key, created.id);
  count.roles++;
  return created;
}

export function overwritesFor(access, { everyone, verified, mod, bot }) {
  const self = { id: bot, allow: [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles, P.ReadMessageHistory] };
  const mute = [P.SendMessages, P.CreatePublicThreads, P.CreatePrivateThreads];
  const team = { id: mod, allow: [P.ViewChannel, P.SendMessages] };
  if (access === 'public') return [{ id: everyone, allow: [P.ViewChannel], deny: mute }, team, self];
  if (access === 'read') return [{ id: everyone, deny: [P.ViewChannel] }, { id: verified, allow: [P.ViewChannel], deny: mute }, team, self];
  if (access === 'team') return [{ id: everyone, deny: [P.ViewChannel] }, { id: mod, allow: [P.ViewChannel] }, self];
  return [{ id: everyone, deny: [P.ViewChannel] }, { id: verified, allow: [P.ViewChannel] }, team, self];
}

async function ensureChannel(guild, def, parent, ids, count) {
  const cache = guild.channels.cache;
  const known = cache.get(getSetting(guild.id, def.key))
    // Team-Kanäle nie über den Namen übernehmen: ein gleichnamiger Kanal könnte öffentlich sein
    ?? (def.access === 'team' ? null : cache.find(c => c.type === def.type && c.name === def.name && (!parent || c.parentId === parent.id)));
  if (known) {
    setSetting(guild.id, def.key, known.id);
    return known;
  }
  const channel = await guild.channels.create({
    name: def.name, type: def.type, topic: def.topic, parent: parent?.id,
    permissionOverwrites: overwritesFor(def.access, ids), reason: 'AviBot setup',
  });
  setSetting(guild.id, def.key, channel.id);
  count.channels++;
  return channel;
}

/** Feste Nachrichten des Bots: [Einstellung, Kanal, Nachricht] */
const posts = () => [
  ['msg_rules', 'ch_rules', show(embed('📋 Rules', RULES))],
  ['msg_verify', 'ch_verify', show(embed('✅ Check-in', `By clicking the button you accept the rules and unlock the server.\n\n${RULES}`), {
    components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('verify').setLabel('Verify').setEmoji('✅').setStyle(ButtonStyle.Success))],
  })],
  ['msg_roles', 'ch_roles', show(embed('🎫 What are you interested in?', 'Click a button to get or remove the role.'), {
    components: [new ActionRowBuilder().addComponents(INTERESTS.map(r =>
      new ButtonBuilder().setCustomId(`role:${r.key}`).setLabel(r.name).setEmoji(r.emoji).setStyle(ButtonStyle.Secondary)))],
  })],
];

async function ensurePost(guild, key, channelKey, payload) {
  const channel = guild.channels.cache.get(getSetting(guild.id, channelKey));
  const old = getSetting(guild.id, key);
  if (old && await channel.messages.fetch(old).catch(() => null)) return;
  setSetting(guild.id, key, (await channel.send(payload)).id);
}

/** Bricht ab, bevor etwas gelöscht wird, wenn das Neuaufbauen danach scheitern würde. */
export function assertCanWipe(guild) {
  // Nur die eigene Bot-Rolle zählt: alle anderen Rollen sind nach dem Löschen weg
  const own = guild.members.me.roles.botRole;
  if (!own?.permissions.has(BOT_PERMISSIONS)) {
    throw new UserError('My bot role is missing permissions. Re-invite me using the invite link. Nothing was deleted.');
  }
  const tooHigh = guild.roles.cache.filter(r => r.id !== guild.id && !r.managed && !r.editable);
  if (tooHigh.size) {
    throw new UserError(`These roles are above mine: ${tooHigh.map(r => r.name).join(', ').slice(0, 800)}. Drag my role to the top. Nothing was deleted.`);
  }
}

/** Löscht alle Kanäle und Rollen. Rollen von Bots und Boostern verwaltet Discord selbst. */
export async function wipeServer(guild) {
  const problems = [];
  const reason = 'AviBot setup: rebuild';
  const channels = [...(await guild.channels.fetch()).values()].filter(Boolean)
    .sort((x, y) => (x.type === ChannelType.GuildCategory) - (y.type === ChannelType.GuildCategory));
  for (const c of channels) await c.delete(reason).catch(err => problems.push(`Channel ${c.name} remained: ${err.message}`));
  for (const r of [...(await guild.roles.fetch()).values()]) {
    if (r.id === guild.id || r.managed) continue;
    await r.delete(reason).catch(err => problems.push(`Role ${r.name} remained: ${err.message}`));
  }
  // Gemerkte Kanäle, Rollen und Nachrichten vergessen, echte Einstellungen behalten
  run("DELETE FROM settings WHERE guild=? AND key NOT IN ('honeypot','squawk')", guild.id);
  return problems;
}

/** Legt alles an, was fehlt. Löscht und ändert nichts Bestehendes. */
export async function buildServer(guild) {
  const count = { roles: 0, channels: 0 };
  const problems = [];
  await guild.roles.fetch();
  await guild.channels.fetch();

  const mod = await ensureRole(guild, MOD_ROLE, count);
  for (const def of [...RANKS].reverse()) await ensureRole(guild, def, count);
  for (const def of INTERESTS) await ensureRole(guild, def, count);
  const verified = await ensureRole(guild, VERIFIED_ROLE, count);

  const ids = { everyone: guild.roles.everyone.id, verified: verified.id, mod: mod.id, bot: guild.client.user.id };
  for (const cat of CATEGORIES) {
    const parent = await ensureChannel(guild, { ...cat, type: ChannelType.GuildCategory }, null, ids, count);
    for (const def of cat.channels) await ensureChannel(guild, def, parent, ids, count);
  }

  for (const [key, channelKey, payload] of posts()) await ensurePost(guild, key, channelKey, payload);
  if (!getSetting(guild.id, 'squawk')) setSetting(guild.id, 'squawk', 'an');
  if (getSetting(guild.id, 'honeypot') !== 'aus') {
    const honeypot = await ensureHoneypot(guild, guild.channels.cache.get(getSetting(guild.id, 'cat_info')));
    if (honeypot.created) count.channels++;
  }
  await enableAutomod(guild).catch(err => problems.push(`AutoMod: ${err.message}`));
  return { ...count, problems };
}

async function checkPassword(i) {
  // Alle anderen würden beim Löschen ihre eigene Admin-Rolle verlieren und sich aussperren
  if (i.user.id !== i.guild.ownerId) throw new UserError('Because this deletes everything, only the server owner can do it.');
  if (limiter.blocked(i.user.id)) throw new UserError('Too many failed attempts. Try again in 15 minutes.');
  if (!verifyPassword(i.fields.getTextInputValue('password'), process.env.SETUP_PASSWORD_HASH)) {
    limiter.fail(i.user.id);
    await modlog(i.guild, '🚫 Setup: wrong password', `${i.user} (${i.user.id})`);
    throw new UserError('Wrong password.');
  }
  limiter.reset(i.user.id);
  if (i.fields.getTextInputValue('confirm').trim().toUpperCase() !== 'DELETE') {
    throw new UserError('Cancelled: the second field must say DELETE. Nothing was deleted.');
  }
}

export default {
  commands: [{
    defer: false, // ein Modal muss die erste Antwort sein
    data: new SlashCommandBuilder().setName('setup').setDescription('DELETES all channels and roles and rebuilds the server (password required)')
      .setDefaultMemberPermissions(P.Administrator),
    async execute(i) {
      if (!process.env.SETUP_PASSWORD_HASH) return i.reply(hidden('No password is set. Run `npm run passwort` first.'));
      const input = new TextInputBuilder().setCustomId('password').setLabel('Setup password').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(100);
      const confirm = new TextInputBuilder().setCustomId('confirm').setLabel('Erases everything! Type DELETE')
        .setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(10);
      await i.showModal(new ModalBuilder().setCustomId('setup').setTitle('Wipe and rebuild the server')
        .addComponents(new ActionRowBuilder().addComponents(input), new ActionRowBuilder().addComponents(confirm)));
    },
  }],
  components: {
    async setup(i) {
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      await checkPassword(i);
      if (running.has(i.guildId)) throw new UserError('Setup is already running.');
      running.add(i.guildId);
      try {
        await i.guild.roles.fetch();
        assertCanWipe(i.guild);
        await i.editReply('🧨 I am now deleting everything and rebuilding. This channel will disappear; the result will be in the new mod-log.');
        const leftovers = await wipeServer(i.guild);
        const r = await buildServer(i.guild);
        r.problems.unshift(...leftovers);
        await modlog(i.guild, '🛠️ Server setup', `Run by ${i.user}: ${r.channels} channels, ${r.roles} roles created${r.problems.length ? `\n⚠️ ${r.problems.join('\n')}` : ''}`);
      } finally {
        running.delete(i.guildId);
      }
    },
    async role(i, key) {
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      const def = INTERESTS.find(r => r.key === key);
      const role = def && i.guild.roles.cache.get(getSetting(i.guildId, key));
      if (!role) throw new UserError('That role no longer exists.');
      if (!isHarmless(role)) throw new UserError('This role has team permissions and cannot be assigned by button.');
      const has = i.member.roles.cache.has(role.id);
      await (has ? i.member.roles.remove(role) : i.member.roles.add(role));
      await i.editReply(has ? `${def.emoji} **${def.name}** removed.` : `${def.emoji} You are now **${def.name}**!`);
    },
  },
};

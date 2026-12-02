import {
  AutoModerationActionType, AutoModerationRuleEventType, AutoModerationRuleTriggerType,
  ChannelType, PermissionFlagsBits as P, SlashCommandBuilder,
} from 'discord.js';
import { all, get, run } from '../db.js';
import { UserError, embed, show, modlog, parseDuration } from '../lib/util.js';

const DAY = 86_400;
const cmd = (name, description, permission) =>
  new SlashCommandBuilder().setName(name).setDescription(description).setDefaultMemberPermissions(permission);
const userOpt = o => o.setName('user').setDescription('Who?').setRequired(true);
const reasonOpt = o => o.setName('reason').setDescription('Reason').setMaxLength(400);
const reasonOf = i => i.options.getString('reason') ?? 'No reason given';
const audit = (i, reason) => `${i.user.tag}: ${reason}`.slice(0, 512);

/** Prüft Rollen-Reihenfolge, damit niemand Gleich- oder Höhergestellte moderiert. */
export function assertCanModerate(i, target) {
  if (target.id === i.user.id) throw new UserError('You cannot do that to yourself.');
  if (target.id === i.client.user.id) throw new UserError('Please leave me alone. ✈️');
  if (target.id === i.guild.ownerId) throw new UserError('The server owner is off limits.');
  if (i.user.id !== i.guild.ownerId && target.roles.highest.comparePositionTo(i.member.roles.highest) >= 0) {
    throw new UserError('This person has a role equal to or higher than yours.');
  }
}

async function memberTarget(i) {
  const user = i.options.getUser('user');
  const member = await i.guild.members.fetch(user.id).catch(() => null);
  if (!member) throw new UserError('This person is not on the server.');
  assertCanModerate(i, member);
  return member;
}

async function banTarget(i) {
  const user = i.options.getUser('user');
  const member = await i.guild.members.fetch(user.id).catch(() => null);
  if (member) {
    assertCanModerate(i, member);
    if (!member.bannable) throw new UserError('My role is too low to ban this person.');
  }
  return user;
}

const notify = (user, guild, text) => user.send(`**${guild.name}**: ${text}`).catch(() => {});

async function done(i, title, user, reason, extra = '') {
  await modlog(i.guild, title, `**Member:** ${user} (${user.id})\n**Moderator:** ${i.user}\n**Reason:** ${reason}${extra}`);
  await i.editReply(show(embed(title, `${user}\n**Reason:** ${reason}${extra}`)));
}

/** Bannen, Nachrichten löschen, wieder entbannen. */
export async function softban(guild, userId, reason) {
  await guild.members.ban(userId, { deleteMessageSeconds: DAY, reason });
  await guild.members.unban(userId, 'Softban: ban lifted');
}

export async function enableAutomod(guild) {
  const rules = await guild.autoModerationRules.fetch();
  const block = [{ type: AutoModerationActionType.BlockMessage }];
  const wanted = [
    { name: 'AviBot Spam', triggerType: AutoModerationRuleTriggerType.Spam },
    { name: 'AviBot Mass Pings', triggerType: AutoModerationRuleTriggerType.MentionSpam, triggerMetadata: { mentionTotalLimit: 6 } },
    {
      name: 'AviBot Invite Links', triggerType: AutoModerationRuleTriggerType.Keyword,
      triggerMetadata: { regexPatterns: ['discord(?:\\.gg|(?:app)?\\.com/invite)/[a-z0-9-]+'] },
    },
  ];
  let created = 0;
  for (const rule of wanted) {
    const exists = rules.some(r => r.name === rule.name
      || (r.triggerType === rule.triggerType && rule.triggerType !== AutoModerationRuleTriggerType.Keyword));
    if (exists) continue;
    await guild.autoModerationRules.create({ ...rule, eventType: AutoModerationRuleEventType.MessageSend, actions: block, enabled: true });
    created++;
  }
  return created;
}

const commands = [
  {
    data: cmd('ban', 'Bans someone, optionally for a limited time', P.BanMembers).addUserOption(userOpt).addStringOption(reasonOpt)
      .addStringOption(o => o.setName('duration').setDescription('e.g. 12h, 7d, 2w (empty = permanent)'))
      .addIntegerOption(o => o.setName('messages').setDescription('Delete messages from the last X days').setMinValue(0).setMaxValue(7)),
    async execute(i) {
      const text = i.options.getString('duration');
      const duration = text ? parseDuration(text) : null;
      if (text && !duration) throw new UserError('Please enter the duration like this: `30m`, `12h`, `7d`, `2w`.');
      const user = await banTarget(i);
      const reason = reasonOf(i);
      const until = duration ? Date.now() + duration : null;
      const extra = until ? `\n**Until:** <t:${Math.floor(until / 1000)}:f>` : '';
      await notify(user, i.guild, `You have been banned. Reason: ${reason}${extra}`);
      await i.guild.members.ban(user.id, { reason: audit(i, reason), deleteMessageSeconds: (i.options.getInteger('messages') ?? 0) * DAY });
      run('DELETE FROM tempbans WHERE guild=? AND user=?', i.guildId, user.id);
      if (until) run('INSERT INTO tempbans VALUES (?,?,?)', i.guildId, user.id, until);
      await done(i, '🔨 Ban', user, reason, extra);
    },
  },
  {
    data: cmd('softban', 'Kicks and deletes the last day of messages', P.BanMembers).addUserOption(userOpt).addStringOption(reasonOpt),
    async execute(i) {
      const member = await memberTarget(i);
      if (!member.bannable) throw new UserError('My role is too low to ban this person.');
      const reason = reasonOf(i);
      await notify(member.user, i.guild, `You were removed by softban and may rejoin. Reason: ${reason}`);
      await softban(i.guild, member.id, audit(i, reason));
      await done(i, '🧹 Softban', member.user, reason);
    },
  },
  {
    data: cmd('unban', 'Lifts a ban', P.BanMembers).addUserOption(userOpt).addStringOption(reasonOpt),
    async execute(i) {
      const user = i.options.getUser('user');
      await i.guild.members.unban(user.id, audit(i, reasonOf(i))).catch(err => {
        throw err.code === 10026 ? new UserError('This person is not banned.') : err;
      });
      run('DELETE FROM tempbans WHERE guild=? AND user=?', i.guildId, user.id);
      await done(i, '🔓 Unbanned', user, reasonOf(i));
    },
  },
  {
    data: cmd('kick', 'Removes someone from the server', P.KickMembers).addUserOption(userOpt).addStringOption(reasonOpt),
    async execute(i) {
      const member = await memberTarget(i);
      if (!member.kickable) throw new UserError('My role is too low to kick this person.');
      const reason = reasonOf(i);
      await notify(member.user, i.guild, `You have been kicked. Reason: ${reason}`);
      await member.kick(audit(i, reason));
      await done(i, '👢 Kick', member.user, reason);
    },
  },
  {
    data: cmd('timeout', 'Mutes someone', P.ModerateMembers).addUserOption(userOpt)
      .addStringOption(o => o.setName('duration').setDescription('e.g. 10m, 2h, 7d (at most 28d)').setRequired(true))
      .addStringOption(reasonOpt),
    async execute(i) {
      const duration = parseDuration(i.options.getString('duration'));
      if (!duration || duration > 28 * DAY * 1000) throw new UserError('Please enter the duration like this: `10m`, `2h`, `7d`, at most `28d`.');
      const member = await memberTarget(i);
      if (!member.moderatable) throw new UserError('I am not allowed to time out this person.');
      const reason = reasonOf(i);
      await member.timeout(duration, audit(i, reason));
      await done(i, '🔇 Timeout', member.user, reason, `\n**Duration:** ${i.options.getString('duration')}`);
    },
  },
  {
    data: cmd('untimeout', 'Lifts a timeout', P.ModerateMembers).addUserOption(userOpt).addStringOption(reasonOpt),
    async execute(i) {
      const member = await memberTarget(i);
      if (!member.moderatable) throw new UserError('I am not allowed to change the timeout of this person.');
      await member.timeout(null, audit(i, reasonOf(i)));
      await done(i, '🔊 Timeout lifted', member.user, reasonOf(i));
    },
  },
  {
    data: cmd('warn', 'Warns someone', P.ModerateMembers).addUserOption(userOpt)
      .addStringOption(o => reasonOpt(o).setRequired(true)),
    async execute(i) {
      const member = await memberTarget(i);
      const reason = reasonOf(i);
      run('INSERT INTO warnings (guild,user,mod,reason,at) VALUES (?,?,?,?,?)', i.guildId, member.id, i.user.id, reason, Date.now());
      const { n } = get('SELECT COUNT(*) n FROM warnings WHERE guild=? AND user=?', i.guildId, member.id);
      await notify(member.user, i.guild, `You have been warned. Reason: ${reason}`);
      await done(i, '⚠️ Warning', member.user, reason, `\n**Warnings:** ${n}`);
    },
  },
  {
    data: cmd('warns', 'Shows the warnings of a member', P.ModerateMembers).addUserOption(userOpt),
    async execute(i) {
      const user = i.options.getUser('user');
      const rows = all('SELECT * FROM warnings WHERE guild=? AND user=? ORDER BY id DESC LIMIT 8', i.guildId, user.id);
      await i.editReply(show(embed(`Warnings for ${user.username}`, rows.length
        ? rows.map(w => `**#${w.id}** <t:${Math.floor(w.at / 1000)}:d> by <@${w.mod}>: ${w.reason}`).join('\n')
        : 'No warnings. 👍')));
    },
  },
  {
    data: cmd('delwarn', 'Deletes a warning', P.ModerateMembers)
      .addIntegerOption(o => o.setName('number').setDescription('Number from /warns').setRequired(true)),
    async execute(i) {
      const id = i.options.getInteger('number');
      const warning = get('SELECT * FROM warnings WHERE id=? AND guild=?', id, i.guildId);
      if (!warning) throw new UserError('That warning does not exist.');
      if (warning.user === i.user.id) throw new UserError('You cannot delete your own warnings.');
      run('DELETE FROM warnings WHERE id=?', id);
      await modlog(i.guild, '🗑️ Warning deleted', `**#${id}** for <@${warning.user}>, deleted by ${i.user}\n**Reason was:** ${warning.reason}`);
      await i.editReply(`Warning #${id} deleted.`);
    },
  },
  {
    data: cmd('clear', 'Deletes messages in this channel', P.ManageMessages)
      .addIntegerOption(o => o.setName('count').setDescription('How many of the latest messages?').setMinValue(1).setMaxValue(100).setRequired(true))
      .addUserOption(o => o.setName('user').setDescription('Only messages from this person')),
    async execute(i) {
      const user = i.options.getUser('user');
      const count = i.options.getInteger('count');
      const messages = [...(await i.channel.messages.fetch({ limit: 100 })).values()]
        .filter(m => !m.pinned && (!user || m.author.id === user.id)).slice(0, count);
      const deleted = await i.channel.bulkDelete(messages, true);
      await modlog(i.guild, '🧽 Messages deleted', `${deleted.size} in ${i.channel} by ${i.user}${user ? ` (only ${user})` : ''}`);
      await i.editReply(`${deleted.size} messages deleted. Pinned messages and those older than 14 days stay.`);
    },
  },
  {
    data: cmd('slowmode', 'Sets the slowmode in this channel', P.ManageChannels)
      .addIntegerOption(o => o.setName('seconds').setDescription('0 = off').setMinValue(0).setMaxValue(21600).setRequired(true)),
    async execute(i) {
      const seconds = i.options.getInteger('seconds');
      await i.channel.setRateLimitPerUser(seconds, audit(i, 'Slowmode'));
      await modlog(i.guild, '🐢 Slowmode', `${i.channel}: ${seconds} s, set by ${i.user}`);
      await i.editReply(seconds ? `Slowmode: ${seconds} seconds.` : 'Slowmode is off.');
    },
  },
  {
    data: cmd('lock', 'Locks or unlocks this channel', P.ManageChannels)
      .addBooleanOption(o => o.setName('locked').setDescription('True = lock, False = unlock').setRequired(true)),
    async execute(i) {
      if (i.channel.type !== ChannelType.GuildText) throw new UserError('This only works in regular text channels.');
      const locked = i.options.getBoolean('locked');
      // Erst den Bot freischalten, sonst sperrt er sich selbst aus
      if (locked) await i.channel.permissionOverwrites.edit(i.client.user.id, { SendMessages: true, ViewChannel: true });
      await i.channel.permissionOverwrites.edit(i.guild.roles.everyone, { SendMessages: locked ? false : null }, { reason: audit(i, 'Lock') });
      await modlog(i.guild, locked ? '🔒 Channel locked' : '🔓 Channel unlocked', `${i.channel} by ${i.user}`);
      await i.editReply(locked ? 'Channel locked.' : 'Channel unlocked.');
    },
  },
  {
    data: cmd('automod', 'Turns on filters against spam, mass pings and invite links', P.ManageGuild),
    async execute(i) {
      const n = await enableAutomod(i.guild);
      await i.editReply(n ? `${n} AutoMod rules created. You can change them under Server Settings → AutoMod.` : 'All rules already exist.');
    },
  },
  {
    data: cmd('userinfo', 'Shows info about a member', P.ModerateMembers).addUserOption(userOpt),
    async execute(i) {
      const user = i.options.getUser('user');
      const member = await i.guild.members.fetch(user.id).catch(() => null);
      const { n } = get('SELECT COUNT(*) n FROM warnings WHERE guild=? AND user=?', i.guildId, user.id);
      const e = embed(user.username, `${user}`).setThumbnail(user.displayAvatarURL()).addFields(
        { name: 'ID', value: user.id, inline: true },
        { name: 'Account created', value: `<t:${Math.floor(user.createdTimestamp / 1000)}:R>`, inline: true },
        { name: 'Joined', value: member ? `<t:${Math.floor(member.joinedTimestamp / 1000)}:R>` : 'Not on the server', inline: true },
        { name: 'Warnings', value: String(n), inline: true },
      );
      await i.editReply(show(e));
    },
  },
];

async function liftTempbans(client) {
  for (const ban of all('SELECT * FROM tempbans WHERE until <= ?', Date.now())) {
    const guild = client.guilds.cache.get(ban.guild);
    if (!guild) continue;
    try {
      await guild.members.unban(ban.user, 'Temporary ban expired');
      await modlog(guild, '⏰ Temporary ban expired', `<@${ban.user}> (${ban.user})`);
    } catch (err) {
      if (err.code !== 10026) { console.error('Unban failed:', err.message); continue; } // nächste Minute erneut
    }
    run('DELETE FROM tempbans WHERE guild=? AND user=?', ban.guild, ban.user);
  }
}

// Antworten sind nur fürs Team sichtbar; das Protokoll steht im Mod-Log.
export default {
  commands: commands.map(c => ({ ...c, ephemeral: true })),
  jobs: [{ name: 'Temporary bans', every: 60_000, run: liftTempbans }],
};


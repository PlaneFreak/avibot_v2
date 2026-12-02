import { SlashCommandBuilder } from 'discord.js';
import { all, get, getSetting, run } from '../db.js';
import { RANKS } from '../lib/layout.js';
import { embed, show, settingChannel } from '../lib/util.js';
import { isHarmless } from './setup.js';

const cooldown = new Map();

export const rankFor = xp => RANKS.findLast(r => xp >= r.xp);

async function syncRole(member, rank) {
  const roles = RANKS.map(r => ({ rank: r, role: member.guild.roles.cache.get(getSetting(member.guild.id, r.key)) })).filter(x => x.role);
  const target = roles.find(x => x.rank === rank)?.role;
  const old = roles.filter(x => x.rank !== rank && member.roles.cache.has(x.role.id)).map(x => x.role);
  if (target && isHarmless(target) && !member.roles.cache.has(target.id)) await member.roles.add(target);
  if (old.length) await member.roles.remove(old);
}

export async function addXp(member, amount, channel) {
  const row = get('INSERT INTO xp VALUES (?,?,?) ON CONFLICT DO UPDATE SET xp=xp+excluded.xp RETURNING xp', member.guild.id, member.id, amount);
  const rank = rankFor(row.xp);
  const promoted = rank !== rankFor(row.xp - amount);
  const roleId = getSetting(member.guild.id, rank.key);
  // Auch ohne Beförderung nachtragen, z. B. wenn /setup die Rollen neu angelegt hat
  if (!promoted && (!roleId || member.roles.cache.has(roleId))) return;
  await syncRole(member, rank).catch(err => console.error('Rank role:', err.message));
  if (promoted) {
    await channel?.send({ content: `🎉 ${member} was promoted to **${rank.name}**!`, allowedMentions: { users: [member.id] } }).catch(() => {});
  }
}

async function onMessage(message) {
  if (!message.guild || message.author.bot || message.system || !message.member) return;
  if (message.channelId === getSetting(message.guild.id, 'ch_honeypot')) return;
  const key = `${message.guild.id}:${message.author.id}`;
  if (Date.now() - (cooldown.get(key) ?? 0) < 60_000) return;
  cooldown.set(key, Date.now());
  await addXp(message.member, 15 + Math.floor(Math.random() * 11), settingChannel(message.guild, 'ch_bot') ?? message.channel);
}

export default {
  commands: [
    {
      data: new SlashCommandBuilder().setName('rank').setDescription('Shows your rank or the rank of another member')
        .addUserOption(o => o.setName('user').setDescription('Who?')),
      async execute(i) {
        const user = i.options.getUser('user') ?? i.user;
        const xp = get('SELECT xp FROM xp WHERE guild=? AND user=?', i.guildId, user.id)?.xp ?? 0;
        const rank = rankFor(xp);
        const next = RANKS[RANKS.indexOf(rank) + 1];
        const part = next ? Math.floor((xp - rank.xp) / (next.xp - rank.xp) * 10) : 10;
        await i.editReply(show(embed(`🎖️ ${user.username}: ${rank.name}`,
          `${'🟦'.repeat(part)}${'⬜'.repeat(10 - part)}\n**${xp} XP**${next ? ` · ${next.xp - xp} to go until ${next.name}` : ' · highest rank!'}`).setColor(rank.color)));
      },
    },
    {
      data: new SlashCommandBuilder().setName('leaderboard').setDescription('The ten most active members'),
      async execute(i) {
        const rows = all('SELECT * FROM xp WHERE guild=? ORDER BY xp DESC LIMIT 10', i.guildId);
        await i.editReply(show(embed('🏆 Leaderboard', rows.map((r, n) => `**${n + 1}.** <@${r.user}> · ${rankFor(r.xp).name} · ${r.xp} XP`).join('\n') || 'No XP earned yet.')));
      },
    },
  ],
  events: { messageCreate: onMessage },
};

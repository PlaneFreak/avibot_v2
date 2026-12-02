import { XMLParser } from 'fast-xml-parser';
import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { get, getSetting, markSeen } from '../db.js';
import { request } from '../lib/http.js';
import { UserError, embed, show, pick, sendTo, settingChannel } from '../lib/util.js';
import { isHarmless } from './setup.js';

const GATES = ['A12', 'A38', 'B24', 'B47', 'C05', 'D08', 'Z69'];

async function welcome(member) {
  if (member.user.bot) return;
  const checkIn = settingChannel(member.guild, 'ch_verify');
  if (!checkIn) return boardingPass(member, 'ch_welcome');
  await sendTo(member.guild, 'ch_welcome', {
    content: `👋 Welcome, ${member}! Check in at ${checkIn} to unlock the whole server.`,
    allowedMentions: { users: [member.id] },
  });
}

async function verify(i) {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const role = i.guild.roles.cache.get(getSetting(i.guildId, 'role_verified'));
  if (!role || !isHarmless(role)) throw new UserError('The Verified role is missing or has too many permissions. Please contact the team.');
  if (i.member.roles.cache.has(role.id)) return i.editReply('You are already verified. ✅');
  await i.member.roles.add(role);
  await i.editReply('✅ Verified! Welcome aboard.');
  await boardingPass(i.member, 'ch_verified');
}

async function boardingPass(member, channelKey) {
  const n = member.guild.memberCount;
  const name = member.user.username.toUpperCase().replace(/`/g, '').slice(0, 24);
  const pass = [
    'BOARDING PASS',
    '------------------------------',
    `PASSENGER  ${name}`,
    `TO         ${member.guild.name.replace(/`/g, '').slice(0, 18)}`,
    `FLIGHT     AV${String(n).padStart(4, '0')}`,
    `GATE       ${pick(GATES)}    SEAT ${Math.ceil(n / 6)}${'ABCDEF'[(n - 1) % 6]}`,
    'CLASS      FIRST',
  ].join('\n');
  const roles = settingChannel(member.guild, 'ch_roles'), rules = settingChannel(member.guild, 'ch_rules');
  await sendTo(member.guild, channelKey, show(embed('🎫 Your boarding pass', `\`\`\`\n${pass}\n\`\`\`${rules ? `Please read ${rules}` : ''}${roles ? `${rules ? ' and pick' : 'Pick'} your roles in ${roles}.` : ''}`)
      .setThumbnail(member.user.displayAvatarURL()), { content: `Welcome aboard, ${member}! ✈️`,
    allowedMentions: { users: [member.id] } }));
}

const parser = new XMLParser({ ignoreAttributes: true });
const plain = v => String(v ?? '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&#8217;/g, "'").replace(/&nbsp;/g, ' ').trim();

export function parseFeed(xml) {
  const channel = parser.parse(xml)?.rss?.channel;
  return {
    title: plain(channel?.title),
    items: [channel?.item ?? []].flat().map(x => ({ title: plain(x.title), link: plain(x.link) }))
      .filter(x => x.title && /^https?:\/\//.test(x.link)),
  };
}

async function news(client) {
  const guilds = client.guilds.cache.filter(g => settingChannel(g, 'ch_news'));
  if (!guilds.size) return;
  for (const url of (process.env.NEWS_FEEDS ?? '').split(',').map(s => s.trim()).filter(Boolean)) {
    try {
      const feed = parseFeed(await (await request(url)).text());
      // Beim allerersten Abruf nur merken, sonst käme eine Flut alter Artikel
      const firstRun = !get("SELECT 1 x FROM seen WHERE kind='feed' AND key=?", url);
      const fresh = feed.items.filter(x => markSeen('news', x.link));
      if (feed.items.length) markSeen('feed', url);
      for (const item of (firstRun ? fresh.slice(0, 1) : fresh.slice(0, 5)).reverse()) {
        for (const guild of guilds.values()) {
          await sendTo(guild, 'ch_news', show(embed(`📰 ${item.title}`).setURL(item.link).setFooter({ text: feed.title || new URL(url).host })));
        }
      }
    } catch (err) {
      console.error(`News ${url}:`, err.message);
    }
  }
}

export default {
  commands: [{
    ephemeral: true,
    data: new SlashCommandBuilder().setName('help').setDescription('What can the bot do?'),
    async execute(i) {
      await i.editReply(show(embed('✈️ AviBot', 'Type `/` to see all commands.').addFields(
        { name: 'Weather & airports', value: '`/metar` `/taf` `/airport` `/wind` `/weatheralert`' },
        { name: 'Live flights', value: '`/flight` `/squawkalert`' },
        { name: 'Photos', value: '`/spot` `/photo-leaderboard` `/logbook` `/deletespot`' },
        { name: 'Flight sim', value: '`/simlink` `/online` `/atc` `/route` `/groupflight`' },
        { name: 'Fun', value: '`/quiz` `/rank` `/leaderboard`' },
        { name: 'Team', value: '`/ban` `/softban` `/unban` `/kick` `/timeout` `/untimeout` `/warn` `/warns` `/delwarn` `/clear` `/slowmode` `/lock` `/automod` `/userinfo` `/honeypot` `/setup`' },
      )));
    },
  }],
  components: { verify },
  events: { guildMemberAdd: welcome },
  jobs: [{ name: 'News', every: 30 * 60_000, run: news }],
};

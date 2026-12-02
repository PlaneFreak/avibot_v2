import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ComponentType, SlashCommandBuilder } from 'discord.js';
import { all, get, getSetting, markSeen, run } from '../db.js';
import { request } from '../lib/http.js';
import { UserError, embed, hidden, isStaff, periodStart, sendTo, settingChannel, show } from '../lib/util.js';
import { addXp } from './ranks.js';

const IMAGES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const MAX_SIZE = 10 * 1024 * 1024;
const DAILY_LIMIT = 3;
const DAY = 86_400_000;

const ratingRows = id => [[1, 2, 3, 4, 5], [6, 7, 8, 9, 10]].map(scores => new ActionRowBuilder().addComponents(scores.map(n =>
  new ButtonBuilder().setCustomId(`rate:${id}:${n}`).setLabel(String(n)).setStyle(ButtonStyle.Secondary))));

function spotMessage(spot) {
  const r = get('SELECT COUNT(*) n, SUM(score) points, AVG(score) average FROM spot_ratings WHERE spot=?', spot.id);
  const newType = spot.type && !get('SELECT 1 x FROM spots WHERE guild=? AND user=? AND type=? AND id<?', spot.guild, spot.user, spot.type, spot.id);
  const lines = [
    spot.place && `📍 ${spot.place}`,
    spot.caption && `“${spot.caption}”`, // Anführungszeichen verhindern Überschriften durch "# "
    `by <@${spot.user}>`,
    newType && '🆕 New type in the logbook!',
    '',
    r.n ? `⭐ **${r.average.toFixed(1)}** average · ${r.n} ${r.n === 1 ? 'rating' : 'ratings'} · **${r.points} points**` : '⭐ No ratings yet. Rate this photo from 1 to 10!',
  ].filter(x => x != null && x !== false);
  return show(embed(spot.reg ? `📸 ${spot.reg} · ${spot.type}` : '📸 New photo', lines.join('\n'))
    .setImage(`attachment://${spot.file}`).setFooter({ text: `Spot #${spot.id}` }), { components: ratingRows(spot.id), allowedMentions: { parse: [] } });
}

function removeSpot(id) {
  run('DELETE FROM spot_ratings WHERE spot=?', id);
  run('DELETE FROM spots WHERE id=?', id);
}

/** Löscht das Team ein Foto direkt in Discord, verschwinden auch seine Punkte. */
async function onDelete(message) {
  const spot = get('SELECT id FROM spots WHERE message=?', message.id);
  if (spot) removeSpot(spot.id);
}

/** Prüft ein Foto, postet es im Foto-Kanal zum Bewerten und trägt es ein. */
async function publish(member, photo, channel, { reg = null, type = null, place = null, caption = null }) {
  const guild = member.guild;
  const ext = IMAGES[photo.contentType?.split(';')[0]];
  if (!ext) throw new UserError('Please attach a JPG, PNG or WebP image.');
  if (photo.size > MAX_SIZE) throw new UserError('The photo is larger than 10 MB.');
  // Über "seen" zählen: ein gelöschtes Foto macht keinen Platz frei
  const { n } = get("SELECT COUNT(*) n FROM seen WHERE kind='photo' AND key LIKE ? AND at>?", `${guild.id}:${member.id}:%`, Date.now() - DAY);
  if (n >= DAILY_LIMIT) throw new UserError(`You can post at most ${DAILY_LIMIT} photos within 24 hours.`);
  // Vor dem Download eintragen, damit gleichzeitige Uploads das Limit nicht umgehen
  const id = Number(run('INSERT INTO spots (guild,user,reg,type,place,channel,at,file,caption) VALUES (?,?,?,?,?,?,?,?,?)',
    guild.id, member.id, reg, type, place, channel.id, Date.now(), `spot.${ext}`, caption).lastInsertRowid);
  const limitKey = `${guild.id}:${member.id}:${id}`;
  markSeen('photo', limitKey);
  let message;
  try {
    // Neu hochladen: die Links von Anhängen laufen ab
    const file = new AttachmentBuilder(Buffer.from(await (await request(photo.url)).arrayBuffer()), { name: `spot.${ext}` });
    message = await channel.send({ ...spotMessage(get('SELECT * FROM spots WHERE id=?', id)), files: [file] });
    run('UPDATE spots SET message=? WHERE id=?', message.id, id);
  } catch (err) {
    removeSpot(id);
    run("DELETE FROM seen WHERE kind='photo' AND key=?", limitKey);
    throw err;
  }
  await addXp(member, 50, settingChannel(guild, 'ch_bot')).catch(err => console.error('Photo XP:', err.message));
  return { id, url: message.url };
}

/** Fotos aus dem Upload-Kanal übernehmen, alles andere dort aufräumen. */
async function onUpload(message) {
  const { guild, author } = message;
  if (!guild || author.bot || message.webhookId || message.system || message.channelId !== getSetting(guild.id, 'ch_upload')) return;
  const problems = new Set();
  let keep = false;
  const channel = settingChannel(guild, 'ch_spotting');
  if (!channel) {
    keep = true;
    problems.add('The photo channel is missing. Please contact the team.');
  } else if (!message.attachments.size) {
    problems.add('This channel is for photos only. Please attach an image.');
  } else {
    const member = message.member ?? await guild.members.fetch(author.id);
    const caption = message.content?.replace(/\s+/g, ' ').trim().slice(0, 300) || null;
    for (const photo of message.attachments.values()) {
      try {
        await publish(member, photo, channel, { caption });
      } catch (err) {
        if (!(err instanceof UserError)) {
          console.error('Photo upload:', err.message);
          keep = true; // Original behalten, damit nichts verloren geht
        }
        problems.add(err instanceof UserError ? err.message : 'A photo could not be posted. Please try that one again.');
      }
    }
  }
  if (!keep) await message.delete().catch(err => console.error('Deleting upload:', err.message));
  if (!problems.size) return;
  const notice = await message.channel.send({ content: `${author} ${[...problems].join(' ')}`, allowedMentions: { users: [author.id] } });
  setTimeout(() => notice.delete().catch(() => {}), 15_000).unref();
}

async function rate(i, id, value) {
  const score = Number(value);
  const spot = get('SELECT * FROM spots WHERE id=? AND guild=?', Number(id), i.guildId);
  if (!spot || !Number.isInteger(score) || score < 1 || score > 10) return i.reply(hidden('This photo no longer exists.'));
  if (spot.user === i.user.id) return i.reply(hidden('You cannot rate your own photo. 😉'));
  // "at" bleibt beim Ändern gleich: so wandern Punkte nicht in eine andere Woche
  run('INSERT INTO spot_ratings VALUES (?,?,?,?) ON CONFLICT DO UPDATE SET score=excluded.score', spot.id, i.user.id, score, Date.now());
  await i.update(spotMessage(spot));
  await i.followUp(hidden(`You rated this photo **${score}/10**. Click another number to change it.`));
}

/** Punkte pro Person: Summe der Bewertungen, die im Zeitraum abgegeben wurden */
export const standings = (guildId, from, to) => all(`SELECT s.user, SUM(r.score) points, COUNT(*) ratings, COUNT(DISTINCT s.id) photos
  FROM spot_ratings r JOIN spots s ON s.id=r.spot WHERE s.guild=? AND r.at>=? AND r.at<?
  GROUP BY s.user ORDER BY points DESC, ratings, s.user LIMIT 10`, guildId, from, to);

const MEDALS = ['🥇', '🥈', '🥉'];
const describe = rows => rows.map((r, n) =>
  `${MEDALS[n] ?? `**${n + 1}.**`} <@${r.user}> · **${r.points} points** · ${(r.points / r.ratings).toFixed(1)} average · ${r.photos} ${r.photos === 1 ? 'photo' : 'photos'}`).join('\n');

/** Postet nach dem Ende jeder Woche und jedes Monats die Bestenliste, auch verspätet, falls der Bot aus war. */
export async function postWinners(client, now = Date.now()) {
  for (const guild of client.guilds.cache.values()) {
    for (const period of ['week', 'month']) {
      const to = periodStart(period, now), from = periodStart(period, to - 1);
      const key = `${guild.id}:${period}:${to}`;
      if (get("SELECT 1 x FROM seen WHERE kind='photowinner' AND key=?", key)) continue;
      const rows = standings(guild.id, from, to);
      if (!rows.length) continue;
      const winners = rows.filter(r => r.points === rows[0].points).map(r => `<@${r.user}>`).join(', ');
      const best = get(`SELECT s.*, SUM(r.score) points FROM spot_ratings r JOIN spots s ON s.id=r.spot
        WHERE s.guild=? AND r.at>=? AND r.at<? GROUP BY s.id ORDER BY points DESC, s.id LIMIT 1`, guild.id, from, to);
      const original = await guild.channels.cache.get(best.channel)?.messages.fetch(best.message).catch(() => null);
      const image = original?.components[0]?.components?.find(c => c.type === ComponentType.MediaGallery)?.items[0]?.media.url;
      const card = embed(`🏆 Best photographer of the ${period}`, [
        `<t:${from / 1000}:D> to <t:${to / 1000 - 1}:D>`, `Congratulations, ${winners}! 🎉`, '', describe(rows),
        ...(original ? ['', `📸 [Best photo](${original.url}) by <@${best.user}> · ${best.points} points`] : []),
      ].join('\n')).setColor(0xf1c40f);
      if (image) card.setImage(image);
      const sent = await sendTo(guild, settingChannel(guild, 'ch_leaderboard') ? 'ch_leaderboard' : 'ch_spotting', show(card));
      if (sent) markSeen('photowinner', key); // sonst in 10 Minuten erneut
    }
  }
}

const commands = [
  {
    ephemeral: true,
    data: new SlashCommandBuilder().setName('spot').setDescription('Submits an aircraft photo with details for your logbook')
      .addAttachmentOption(o => o.setName('photo').setDescription('JPG, PNG or WebP, at most 10 MB').setRequired(true))
      .addStringOption(o => o.setName('registration').setDescription('e.g. D-AIMA').setRequired(true).setMaxLength(12))
      .addStringOption(o => o.setName('type').setDescription('e.g. A388').setRequired(true).setMaxLength(30))
      .addStringOption(o => o.setName('location').setDescription('e.g. EDDF').setRequired(true).setMaxLength(60)),
    async execute(i) {
      const spot = await publish(i.member, i.options.getAttachment('photo'), settingChannel(i.guild, 'ch_spotting') ?? i.channel, {
        reg: i.options.getString('registration').trim().toUpperCase(),
        type: i.options.getString('type').trim().toUpperCase(),
        place: i.options.getString('location').trim(),
      });
      await i.editReply(`Saved as spot #${spot.id}: ${spot.url}`);
    },
  },
  {
    data: new SlashCommandBuilder().setName('photo-leaderboard').setDescription('Current photo points')
      .addStringOption(o => o.setName('period').setDescription('This week or this month? (default: week)').addChoices(
        { name: 'This week', value: 'week' }, { name: 'This month', value: 'month' })),
    async execute(i) {
      const period = i.options.getString('period') ?? 'week';
      const rows = standings(i.guildId, periodStart(period), Date.now() + 1);
      await i.editReply(show(embed(`📸 Photo leaderboard: this ${period}`, describe(rows) || 'No ratings yet.')));
    },
  },
  {
    data: new SlashCommandBuilder().setName('logbook').setDescription('Shows a spotter logbook').addUserOption(o => o.setName('user').setDescription('Who?')),
    async execute(i) {
      const user = i.options.getUser('user') ?? i.user;
      const s = get('SELECT COUNT(*) n, COUNT(DISTINCT type) types, COUNT(DISTINCT reg) regs FROM spots WHERE guild=? AND user=?', i.guildId, user.id);
      const last = all('SELECT * FROM spots WHERE guild=? AND user=? ORDER BY id DESC LIMIT 10', i.guildId, user.id);
      const line = x => `#${x.id} ${x.reg ? `**${x.reg}** ${x.type}, ${x.place}` : x.caption?.slice(0, 80) ?? 'Photo'} (<t:${Math.floor(x.at / 1000)}:d>)`;
      await i.editReply(show(embed(`📒 Logbook of ${user.username}`, s.n
        ? `**${s.n}** photos · **${s.types}** types · **${s.regs}** aircraft\n\n${last.map(line).join('\n')}`
        : 'Still empty. Get started with `/spot`!')));
    },
  },
  {
    ephemeral: true,
    data: new SlashCommandBuilder().setName('deletespot').setDescription('Deletes one of your photos and its points')
      .addIntegerOption(o => o.setName('number').setDescription('Spot number').setRequired(true)),
    async execute(i) {
      const spot = get('SELECT * FROM spots WHERE id=? AND guild=?', i.options.getInteger('number'), i.guildId);
      if (!spot) throw new UserError('That spot does not exist.');
      if (spot.user !== i.user.id && !isStaff(i.member)) throw new UserError('That is not your spot.');
      await i.guild.channels.cache.get(spot.channel)?.messages.delete(spot.message).catch(err => {
        if (err.code !== 10008) throw err; // 10008: Nachricht ist schon weg
      });
      removeSpot(spot.id);
      await i.editReply(`Spot #${spot.id} deleted.`);
    },
  },
];

export default {
  commands,
  components: { rate },
  events: {
    messageCreate: onUpload,
    messageDelete: onDelete,
    messageDeleteBulk: async messages => { for (const m of messages.values()) await onDelete(m); },
  },
  jobs: [{ name: 'Photo winners', every: 10 * 60_000, run: postWinners }],
};

import { ContainerBuilder, MessageFlags, PermissionFlagsBits, TextDisplayBuilder } from 'discord.js';
import { getSetting } from '../db.js';

export const COLOR = 0x1e6fd9;
const MAX_TEXT = 3900; // Discord erlaubt 4000 Zeichen pro Components-V2-Nachricht

/** Sammelt den Inhalt einer Karte. show() macht daraus eine Components-V2-Nachricht. */
class Card {
  color = COLOR;
  fields = [];
  constructor(title, description = '') {
    this.title = title.replace(/\s+/g, ' ').slice(0, 256);
    this.description = description;
  }
  setColor(color) { this.color = color; return this; }
  setURL(url) { this.url = url; return this; }
  setImage(url) { this.image = url; return this; }
  setThumbnail(url) { this.thumbnail = url; return this; }
  setFooter({ text }) { this.footer = text; return this; }
  setTimestamp() { this.at = Math.floor(Date.now() / 1000); return this; }
  addFields(...fields) { this.fields.push(...fields); return this; }

  build(rows, used) {
    const title = this.url ? `[${this.title.replace(/\[/g, '(').replace(/\]/g, ')')}](${this.url})` : this.title;
    const footer = [this.footer, this.at && `<t:${this.at}:f>`].filter(Boolean).join(' · ');
    let room = MAX_TEXT - used - title.length - footer.length - 20;
    const description = this.description.slice(0, Math.max(0, room));
    room -= description.length;
    const fields = [];
    for (const f of this.fields) {
      const line = f.inline ? `**${f.name}:** ${f.value}` : `**${f.name}**\n${f.value}`;
      if (line.length + 1 > room) break;
      room -= line.length + 1;
      fields.push(line);
    }

    const container = new ContainerBuilder().setAccentColor(this.color);
    const head = t => t.setContent(`### ${title}${description ? `\n${description}` : ''}`);
    if (this.thumbnail) container.addSectionComponents(s => s.addTextDisplayComponents(head).setThumbnailAccessory(t => t.setURL(this.thumbnail)));
    else container.addTextDisplayComponents(head);
    if (fields.length) container.addTextDisplayComponents(t => t.setContent(fields.join('\n')));
    if (this.image) container.addMediaGalleryComponents(g => g.addItems(item => item.setURL(this.image)));
    if (footer) container.addTextDisplayComponents(t => t.setContent(`-# ${footer}`));
    if (rows.length) container.addActionRowComponents(...rows);
    return container;
  }
}

export const embed = (title, description) => new Card(title, description);

/** Macht aus einer Karte die fertige Nachricht. `content` steht über der Karte, `components` sind Knopfreihen darin. */
export function show(card, { content, components = [], ...rest } = {}) {
  return {
    ...rest,
    flags: MessageFlags.IsComponentsV2,
    components: [...(content ? [new TextDisplayBuilder().setContent(content)] : []), card.build(components, content?.length ?? 0)],
  };
}
export const hidden = content => ({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });

/** Fehler, dessen Text dem Nutzer gezeigt werden darf. */
export class UserError extends Error {}

export const isStaff = member => Boolean(member?.permissions?.has?.(PermissionFlagsBits.ModerateMembers));

export function settingChannel(guild, key) {
  const id = getSetting(guild.id, key);
  const channel = id ? guild.channels.cache.get(id) : null;
  return channel?.isTextBased() ? channel : null;
}

export async function sendTo(guild, key, payload) {
  const channel = settingChannel(guild, key);
  if (!channel) return null;
  return channel.send({ allowedMentions: { parse: [] }, ...payload }).catch(err => {
    console.error(`Sending to #${channel.name} failed:`, err.message);
    return null;
  });
}

export const modlog = (guild, title, text) => sendTo(guild, 'ch_modlog', show(embed(title, text).setTimestamp()));

const UNITS = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };
/** "10m", "2h", "7d", "1w" -> Millisekunden, sonst null */
export function parseDuration(text) {
  const m = /^(\d{1,4})\s*([mhdw])$/i.exec(text.trim());
  return m && Number(m[1]) > 0 ? Number(m[1]) * UNITS[m[2].toLowerCase()] : null;
}

const berlin = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Berlin', hourCycle: 'h23', weekday: 'short',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});
export const berlinParts = ms => Object.fromEntries(berlin.formatToParts(ms).map(p => [p.type, p.value]));

/** "24.12.2026 19:30" deutscher Zeit -> Zeitstempel, sonst null */
export function parseBerlin(text) {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const [, d, mo, y, h, mi] = m.map(Number);
  const want = Date.UTC(y, mo - 1, d, h, mi);
  for (const offset of [2, 1]) {
    const ts = want - offset * 3_600_000;
    const p = berlinParts(ts);
    if (+p.year === y && +p.month === mo && +p.day === d && +p.hour === h && +p.minute === mi) return ts;
  }
  return null;
}

/** Beginn der Woche (Montag) oder des Monats, 0 Uhr deutscher Zeit */
export function periodStart(period, now = Date.now()) {
  const p = berlinParts(now);
  const back = period === 'month' ? Number(p.day) - 1 : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.weekday);
  const day = new Date(Date.UTC(p.year, p.month - 1, p.day - back));
  return parseBerlin(`${day.getUTCDate()}.${day.getUTCMonth() + 1}.${day.getUTCFullYear()} 0:00`);
}

export const pick = list => list[Math.floor(Math.random() * list.length)];
export function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

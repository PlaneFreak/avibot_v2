import { PermissionFlagsBits as P, SlashCommandBuilder } from 'discord.js';
import { getSetting, markSeen, setSetting } from '../db.js';
import { getJson } from '../lib/http.js';
import { UserError, embed, show, sendTo, settingChannel } from '../lib/util.js';

const API = 'https://api.adsb.lol/v2';
const SQUAWKS = { 7500: 'Hijacking (code)', 7600: 'Radio failure', 7700: 'Emergency' };
// Flugnummern auf dem Ticket (LH400) heißen am Radar anders (DLH400)
const AIRLINES = {
  LH: 'DLH', EW: 'EWG', DE: 'CFG', X3: 'TUI', OS: 'AUA', LX: 'SWR', BA: 'BAW', AF: 'AFR', KL: 'KLM', EK: 'UAE', QR: 'QTR', EY: 'ETD',
  TK: 'THY', FR: 'RYR', U2: 'EZY', W6: 'WZZ', IB: 'IBE', VY: 'VLG', AZ: 'ITY', SK: 'SAS', AY: 'FIN', LO: 'LOT', TP: 'TAP', SN: 'BEL',
  UA: 'UAL', AA: 'AAL', DL: 'DAL', AC: 'ACA', SQ: 'SIA', CX: 'CPA', QF: 'QFA', NH: 'ANA', JL: 'JAL', '5X': 'UPS', FX: 'FDX',
};

export function toCallsign(text) {
  const code = text.toUpperCase().replace(/\s+/g, '');
  const m = /^([A-Z0-9]{2})(\d{1,4}[A-Z]?)$/.exec(code);
  return m && AIRLINES[m[1]] ? AIRLINES[m[1]] + m[2] : code;
}

const height = a => a.alt_baro === 'ground' ? 'on the ground' : a.alt_baro != null ? `${a.alt_baro} ft` : '?';

export function aircraftEmbed(a, title) {
  const map = a.hex ? `[Open map](https://globe.adsbexchange.com/?icao=${a.hex.replace('~', '')})` : '?';
  return embed(title, `${a.t ?? 'Unknown type'} · ${a.r ?? 'Unknown registration'}`).addFields(
    { name: 'Altitude', value: height(a), inline: true },
    { name: 'Speed', value: a.gs != null ? `${Math.round(a.gs)} kt` : '?', inline: true },
    { name: 'Track', value: a.track != null ? `${Math.round(a.track)}°` : '?', inline: true },
    { name: 'Vertical rate', value: a.baro_rate != null ? `${a.baro_rate} ft/min` : '?', inline: true },
    { name: 'Squawk', value: a.squawk ?? '?', inline: true },
    { name: 'Position', value: a.lat != null ? `${a.lat.toFixed(3)}, ${a.lon.toFixed(3)}\n${map}` : map, inline: true },
  ).setFooter({ text: 'Source: adsb.lol (volunteer data, may have gaps)' });
}

async function checkSquawks(client) {
  const guilds = client.guilds.cache.filter(g => getSetting(g.id, 'squawk') === 'an' && settingChannel(g, 'ch_alerts'));
  if (!guilds.size) return;
  for (const [code, meaning] of Object.entries(SQUAWKS)) {
    const { ac = [] } = await getJson(`${API}/sqk/${code}`, 30_000);
    for (const a of ac) {
      // Am Boden wird oft getestet; alte Signale ignorieren
      if (a.alt_baro === 'ground' || a.alt_baro == null || (a.seen ?? 0) > 60) continue;
      if (!markSeen('squawk', `${a.hex}:${code}`, 6 * 3_600_000)) continue;
      const e = aircraftEmbed(a, `🚨 Squawk ${code}: ${meaning} · ${a.flight?.trim() || a.r || a.hex}`).setColor(0xd93025)
        .addFields({ name: 'Note', value: 'Not confirmed. It could also be a test, an input error or a reception error.' });
      for (const guild of guilds.values()) await sendTo(guild, 'ch_alerts', show(e));
    }
  }
}

export default {
  commands: [
    {
      data: new SlashCommandBuilder().setName('flight').setDescription('Where is this aircraft right now?')
        .addStringOption(o => o.setName('flight').setDescription('Callsign, flight number or registration, e.g. DLH400, LH400, D-AIMA').setRequired(true).setMaxLength(12)),
      async execute(i) {
        const text = i.options.getString('flight');
        const callsign = toCallsign(text);
        if (!/^[A-Z0-9-]{2,10}$/.test(callsign)) throw new UserError('Only letters, numbers and hyphens, please.');
        let { ac = [] } = await getJson(`${API}/callsign/${callsign}`, 15_000);
        if (!ac.length) ({ ac = [] } = await getJson(`${API}/reg/${callsign}`, 15_000));
        if (!ac.length) {
          throw new UserError(`**${callsign}** can't be received right now. It may not be flying, be out of range or use a different callsign.`);
        }
        await i.editReply(show(aircraftEmbed(ac[0], `✈️ ${ac[0].flight?.trim() || ac[0].r || callsign}`)));
      },
    },
    {
      ephemeral: true,
      data: new SlashCommandBuilder().setName('squawkalert').setDescription('Reports emergency squawks 7500, 7600 and 7700 worldwide').setDefaultMemberPermissions(P.ManageGuild)
        .addBooleanOption(o => o.setName('on').setDescription('On or off?').setRequired(true)),
      async execute(i) {
        const on = i.options.getBoolean('on');
        setSetting(i.guildId, 'squawk', on ? 'an' : 'aus');
        if (on && !settingChannel(i.guild, 'ch_alerts')) setSetting(i.guildId, 'ch_alerts', i.channelId);
        await i.editReply(on ? `Squawk alerts are on in ${settingChannel(i.guild, 'ch_alerts')}.` : 'Squawk alerts are off.');
      },
    },
  ],
  jobs: [{ name: 'Squawk alerts', every: 2 * 60_000, run: checkSquawks }],
};

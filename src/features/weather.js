import { PermissionFlagsBits as P, SlashCommandBuilder } from 'discord.js';
import { all, markSeen, run, setSetting } from '../db.js';
import { airportData, windComponents } from '../lib/airports.js';
import {
  CATEGORY, alertConditions, checkIcao, describeClouds, describeVisibility, describeWind, describeWx, fetchMetar, fetchTaf, visibilityMeters,
} from '../lib/metar.js';
import { UserError, embed, show, sendTo, settingChannel } from '../lib/util.js';

const icaoOpt = o => o.setName('airport').setDescription('ICAO code, e.g. EDDF').setRequired(true).setMaxLength(8);
const NOTE = 'For information only, not for flight planning · Source: aviationweather.gov';
const time = seconds => `<t:${seconds}:t>`;

/** Nimmt ICAO oder IATA (FRA) und liefert den ICAO-Code. */
async function resolveIcao(text) {
  if (!/^[a-z]{3}$/i.test(text.trim())) return checkIcao(text);
  const airport = (await airportData()).find(text);
  if (!airport) throw new UserError('I do not know that airport.');
  return checkIcao(airport.icao);
}

async function metarOrFail(icao) {
  const m = await fetchMetar(icao);
  if (!m) throw new UserError(`**${icao}** currently has no METAR.`);
  return m;
}

const commands = [
  {
    data: new SlashCommandBuilder().setName('metar').setDescription('Current airport weather, explained in plain words').addStringOption(icaoOpt),
    async execute(i) {
      const m = await metarOrFail(await resolveIcao(i.options.getString('airport')));
      const cat = CATEGORY[m.fltCat];
      const e = embed(`${cat?.icon ?? '⚪'} ${m.icaoId} · ${m.name}`, `\`\`\`${m.rawOb}\`\`\``).addFields(
        { name: 'Wind', value: describeWind(m), inline: true },
        { name: 'Visibility', value: describeVisibility(visibilityMeters(m)), inline: true },
        { name: 'Clouds', value: describeClouds(m.clouds).slice(0, 1024), inline: true },
        { name: 'Temperature / Dew point', value: `${m.temp ?? '?'} °C / ${m.dewp ?? '?'} °C`, inline: true },
        { name: 'QNH', value: m.altim ? `${Math.round(m.altim)} hPa` : '?', inline: true },
        { name: 'Category (US)', value: m.fltCat ?? 'unknown', inline: true },
      ).setFooter({ text: NOTE });
      if (m.wxString) e.addFields({ name: 'Weather', value: describeWx(m.wxString) });
      e.addFields({ name: 'Reported', value: `<t:${m.obsTime}:R>` });
      if (cat) e.setColor(cat.color);
      await i.editReply(show(e));
    },
  },
  {
    data: new SlashCommandBuilder().setName('taf').setDescription('Airport forecast').addStringOption(icaoOpt),
    async execute(i) {
      const icao = await resolveIcao(i.options.getString('airport'));
      const t = await fetchTaf(icao);
      if (!t) throw new UserError(`**${icao}** currently has no TAF.`);
      const e = embed(`📅 TAF ${t.icaoId} · ${t.name}`, `\`\`\`${t.rawTAF}\`\`\``).setFooter({ text: NOTE });
      for (const f of t.fcsts.slice(0, 12)) {
        const meters = { '6+': 10_000 }[f.visib] ?? (parseFloat(f.visib) ? Math.round(parseFloat(f.visib) * 1609 / 100) * 100 : null);
        const lines = [
          f.wspd != null && `💨 ${describeWind(f)}`,
          meters != null && `👁️ ${f.visib === '6+' ? 'good (over 9 km)' : `about ${describeVisibility(meters)}`}`,
          f.wxString && `🌦️ ${describeWx(f.wxString)}`,
          f.clouds?.length && `☁️ ${describeClouds(f.clouds)}`,
        ].filter(Boolean);
        const label = [f.probability && `${f.probability} %`, { TEMPO: 'temporarily', BECMG: 'becoming', FM: 'from then on', PROB: 'possible' }[f.fcstChange] ?? f.fcstChange].filter(Boolean).join(' ') || 'Base forecast';
        e.addFields({ name: label, value: `${time(f.timeFrom)} to ${time(f.timeTo)}\n${lines.join('\n') || 'no details'}`.slice(0, 400) });
      }
      await i.editReply(show(e));
    },
  },
  {
    data: new SlashCommandBuilder().setName('airport').setDescription('Runways, frequencies and location of an airport').addStringOption(icaoOpt),
    async execute(i) {
      const a = (await airportData()).find(i.options.getString('airport'));
      if (!a) throw new UserError('I do not know that airport.');
      const runways = a.runways.map(r => `**${r.ends.map(x => x.id).join('/')}** ${Math.round(r.length * 0.3048)} × ${Math.round(r.width * 0.3048)} m, ${r.surface || '?'}`);
      const freqs = a.freqs.slice(0, 15).map(f => `**${f.type}** ${f.mhz} ${f.name}`);
      await i.editReply(show(embed(`🛬 ${a.icao}${a.iata ? ` / ${a.iata}` : ''} · ${a.name}`, `${a.city || '?'}, ${a.country} :flag_${a.country.toLowerCase()}:`).addFields(
        { name: 'Elevation', value: a.elev ? `${a.elev} ft` : '?', inline: true },
        { name: 'Map', value: `[OpenStreetMap](https://www.openstreetmap.org/?mlat=${a.lat}&mlon=${a.lon}#map=13/${a.lat}/${a.lon})`, inline: true },
        { name: 'Runways', value: runways.join('\n').slice(0, 1024) || 'no data' },
        { name: 'Frequencies (MHz)', value: freqs.join('\n').slice(0, 1024) || 'no data' },
      ).setFooter({ text: 'Source: OurAirports, not for flight planning' })));
    },
  },
  {
    data: new SlashCommandBuilder().setName('wind').setDescription('Headwind and crosswind for every runway').addStringOption(icaoOpt),
    async execute(i) {
      const icao = await resolveIcao(i.options.getString('airport'));
      const [m, data] = await Promise.all([metarOrFail(icao), airportData()]);
      const ends = (data.find(icao)?.runways ?? []).flatMap(r => r.ends).filter(x => x.heading != null);
      if (!ends.length) throw new UserError('I have no runway data for this airport.');
      if (m.wspd == null || (m.wspd > 0 && typeof m.wdir !== 'number')) {
        throw new UserError(`Wind ${describeWind(m)}: I can't calculate anything without a fixed direction.`);
      }
      const rows = ends.map(x => ({ id: x.id, ...windComponents(x.heading, m.wdir ?? 0, m.wspd) })).sort((a, b) => b.head - a.head);
      const lines = rows.slice(0, 20).map(r => `**${r.id}**: ${r.head >= 0 ? `headwind ${r.head}` : `⚠️ tailwind ${-r.head}`} kt, crosswind ${r.cross} kt${r.cross ? ` from the ${r.side}` : ''}`);
      await i.editReply(show(embed(`💨 Wind at ${icao}`, `${describeWind(m)} (<t:${m.obsTime}:R>)\n\n${lines.join('\n')}`)
        .setFooter({ text: 'Calculated without gusts. The tower decides which runway is active.' })));
    },
  },
  {
    ephemeral: true,
    data: new SlashCommandBuilder().setName('weatheralert').setDescription('Warns about storms, poor visibility or thunderstorms').setDefaultMemberPermissions(P.ManageGuild)
      .addSubcommand(s => s.setName('on').setDescription('Monitor an airport').addStringOption(icaoOpt)
        .addIntegerOption(o => o.setName('wind').setDescription('From how many knots? (default 30)').setMinValue(10).setMaxValue(150))
        .addIntegerOption(o => o.setName('visibility').setDescription('At how many meters or less? (default 1000)').setMinValue(50).setMaxValue(9000)))
      .addSubcommand(s => s.setName('off').setDescription('Stop monitoring').addStringOption(icaoOpt))
      .addSubcommand(s => s.setName('list').setDescription('Show monitored airports')),
    async execute(i) {
      const sub = i.options.getSubcommand();
      const rows = all('SELECT * FROM weather_alerts WHERE guild=?', i.guildId);
      if (sub === 'list') {
        return i.editReply(rows.map(r => `**${r.icao}**: from ${r.wind} kt, visibility down to ${r.vis} m, thunderstorms`).join('\n') || 'No airports are being monitored.');
      }
      const icao = await resolveIcao(i.options.getString('airport'));
      if (sub === 'off') {
        const { changes } = run('DELETE FROM weather_alerts WHERE guild=? AND icao=?', i.guildId, icao);
        return i.editReply(changes ? `${icao} is no longer monitored.` : `${icao} was not being monitored.`);
      }
      if (rows.length >= 10 && !rows.some(r => r.icao === icao)) throw new UserError('At most 10 airports per server.');
      await metarOrFail(icao);
      const wind = i.options.getInteger('wind') ?? 30, vis = i.options.getInteger('visibility') ?? 1000;
      run("INSERT INTO weather_alerts (guild,icao,wind,vis) VALUES (?,?,?,?) ON CONFLICT DO UPDATE SET wind=excluded.wind, vis=excluded.vis, active=''", i.guildId, icao, wind, vis);
      if (!settingChannel(i.guild, 'ch_alerts')) setSetting(i.guildId, 'ch_alerts', i.channelId);
      await i.editReply(`I'll post in ${settingChannel(i.guild, 'ch_alerts')} when **${icao}** has wind of ${wind} kt or more, visibility of ${vis} m or less, or a reported thunderstorm.`);
    },
  },
];

async function checkAlerts(client) {
  for (const row of all('SELECT * FROM weather_alerts')) {
    const guild = client.guilds.cache.get(row.guild);
    if (!guild) continue;
    try {
      const m = await fetchMetar(row.icao);
      if (!m || Date.now() / 1000 - m.obsTime > 2 * 3600) continue; // alte Meldungen lösen nichts aus
      const found = alertConditions(m, row);
      const before = row.active.split(',');
      const fresh = Object.keys(found).filter(k => !before.includes(k) && markSeen('weather', `${row.guild}:${row.icao}:${k}`, 3_600_000));
      if (fresh.length) {
        await sendTo(guild, 'ch_alerts', show(embed(`🚨 Weather alert ${row.icao} · ${m.name}`, `${fresh.map(k => found[k]).join('\n')}\n\`\`\`${m.rawOb}\`\`\``).setColor(0xe67e22)));
      }
      run('UPDATE weather_alerts SET active=? WHERE guild=? AND icao=?', Object.keys(found).join(','), row.guild, row.icao);
    } catch (err) {
      console.error(`Weather alert ${row.icao}:`, err.message);
    }
  }
}

export default { commands, jobs: [{ name: 'Weather alerts', every: 10 * 60_000, run: checkAlerts }] };

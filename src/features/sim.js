import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { all, get, run } from '../db.js';
import { airportData, distanceNm } from '../lib/airports.js';
import { getJson } from '../lib/http.js';
import { checkIcao } from '../lib/metar.js';
import { UserError, embed, show, isStaff, parseBerlin, pick, settingChannel } from '../lib/util.js';

// Reisetempo (kt), maximale Reichweite (NM), benötigte Piste (ft)
const AIRCRAFT = {
  C172: { name: 'Cessna 172', kt: 115, range: 550, runway: 2000 },
  TBM9: { name: 'TBM 930', kt: 310, range: 1400, runway: 3000 },
  AT76: { name: 'ATR 72', kt: 275, range: 800, runway: 4500 },
  E190: { name: 'Embraer 190', kt: 440, range: 2300, runway: 6000 },
  A320: { name: 'Airbus A320', kt: 450, range: 3000, runway: 6500 },
  B738: { name: 'Boeing 737-800', kt: 450, range: 2900, runway: 6500 },
  A359: { name: 'Airbus A350-900', kt: 488, range: 8000, runway: 8500 },
  B77W: { name: 'Boeing 777-300ER', kt: 488, range: 7300, runway: 9000 },
  A388: { name: 'Airbus A380', kt: 488, range: 8000, runway: 9800 },
};
const VATSIM = 'https://data.vatsim.net/v3/vatsim-data.json';
const IVAO = 'https://api.ivao.aero/v2/tracker/whazzup';

/** Bringt VATSIM und IVAO auf ein gemeinsames Format. */
export function normalize(vatsim, ivao) {
  return [
    ...(vatsim?.pilots ?? []).map(p => ({ network: 'VATSIM', id: p.cid, kind: 'pilot', callsign: p.callsign, dep: p.flight_plan?.departure, arr: p.flight_plan?.arrival, type: p.flight_plan?.aircraft_short })),
    // facility 0 sind nur Beobachter
    ...(vatsim?.controllers ?? []).filter(c => c.facility > 0).map(c => ({ network: 'VATSIM', id: c.cid, kind: 'atc', callsign: c.callsign, freq: c.frequency })),
    ...(ivao?.clients?.pilots ?? []).map(p => ({ network: 'IVAO', id: p.userId, kind: 'pilot', callsign: p.callsign, dep: p.flightPlan?.departureId, arr: p.flightPlan?.arrivalId, type: p.flightPlan?.aircraftId })),
    ...(ivao?.clients?.atcs ?? []).map(c => ({ network: 'IVAO', id: c.userId, kind: 'atc', callsign: c.callsign, freq: c.atcSession?.frequency?.toFixed(3) })),
  ];
}

async function online() {
  const [v, o] = await Promise.allSettled([getJson(VATSIM), getJson(IVAO)]);
  if (v.status === 'rejected' && o.status === 'rejected') throw new UserError('VATSIM and IVAO are not responding right now.');
  const missing = [v.status === 'rejected' && 'VATSIM', o.status === 'rejected' && 'IVAO'].filter(Boolean);
  return { clients: normalize(v.value, o.value), note: missing.length ? `\n\n⚠️ ${missing[0]} is not responding right now.` : '' };
}

const describe = c => c.kind === 'atc'
  ? `🎙️ **${c.callsign}** ${c.freq ?? ''} (${c.network})`
  : `✈️ **${c.callsign}** ${c.dep ?? '?'} → ${c.arr ?? '?'} ${c.type ?? ''} (${c.network})`;

export function findRoute(airports, plane, maxHours, start) {
  const usable = airports.filter(a => a.runways.some(r => r.length >= plane.runway));
  const maxNm = Math.min(plane.range, Math.max(0, maxHours - 0.5) * plane.kt); // 30 Minuten für Start und Landung
  const minNm = Math.min(50, maxNm / 2);
  for (let n = 0; n < (start ? 1 : 50); n++) {
    const dep = start ?? pick(usable);
    if (!dep) return null;
    const targets = usable.map(a => ({ arr: a, nm: distanceNm(dep, a) })).filter(x => x.nm >= minNm && x.nm <= maxNm);
    // Lieber lange Strecken, damit die gewünschte Zeit ausgenutzt wird
    const far = targets.filter(x => x.nm >= maxNm * 0.6);
    if (targets.length) return { dep, ...pick(far.length ? far : targets) };
  }
  return null;
}

function flightMessage(f) {
  const pilots = all('SELECT user FROM flight_pilots WHERE flight=?', f.id).map(p => `<@${p.user}>`);
  const at = Math.floor(f.at / 1000);
  const closed = f.state === 'cancelled' || f.at < Date.now();
  return show(embed(`${f.state === 'cancelled' ? '❌ Cancelled: ' : '🛫 '}${f.title}`, `**${f.dep} → ${f.arr}** in ${f.aircraft}\n🕒 <t:${at}:F> (<t:${at}:R>)\nHosted by <@${f.host}>`).addFields(
      { name: 'Route', value: f.route || 'your choice' },
      { name: `Joining (${pilots.length})`, value: (pilots.slice(0, 40).join(', ') + (pilots.length > 40 ? ' …' : '')) || 'nobody yet' },
    ).setFooter({ text: `Group Flight #${f.id}` }), { components: closed ? [] : [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`gf:join:${f.id}`).setLabel('Join').setEmoji('✈️').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`gf:leave:${f.id}`).setLabel('Leave').setStyle(ButtonStyle.Secondary))],
    allowedMentions: { parse: [] } });
}

const commands = [
  {
    ephemeral: true,
    data: new SlashCommandBuilder().setName('simlink').setDescription('Links your VATSIM or IVAO number')
      .addStringOption(o => o.setName('network').setDescription('Which one?').setRequired(true).addChoices({ name: 'VATSIM (CID)', value: 'VATSIM' }, { name: 'IVAO (VID)', value: 'IVAO' }))
      .addIntegerOption(o => o.setName('number').setDescription('Your number, 0 = remove').setRequired(true).setMinValue(0).setMaxValue(99_999_999)),
    async execute(i) {
      const network = i.options.getString('network'), id = i.options.getInteger('number');
      if (!id) {
        run('DELETE FROM sim_ids WHERE guild=? AND user=? AND network=?', i.guildId, i.user.id, network);
        return i.editReply(`${network} link removed.`);
      }
      const other = get('SELECT user FROM sim_ids WHERE guild=? AND network=? AND sim_id=? AND user<>?', i.guildId, network, id, i.user.id);
      if (other) throw new UserError('Someone else has already linked this number. Please contact the team.');
      run('INSERT INTO sim_ids VALUES (?,?,?,?) ON CONFLICT DO UPDATE SET sim_id=excluded.sim_id', i.guildId, i.user.id, network, id);
      await i.editReply(`${network} ${id} linked. Others can now see you in \`/online\`.`);
    },
  },
  {
    data: new SlashCommandBuilder().setName('online').setDescription('Who from the server is flying or controlling on VATSIM/IVAO?'),
    async execute(i) {
      const links = new Map(all('SELECT * FROM sim_ids WHERE guild=?', i.guildId).map(r => [`${r.network}:${r.sim_id}`, r.user]));
      const { clients, note } = await online();
      const lines = clients.filter(c => links.has(`${c.network}:${c.id}`)).map(c => `<@${links.get(`${c.network}:${c.id}`)}> ${describe(c)}`);
      await i.editReply(show(embed('🌐 Online now', (lines.slice(0, 30).join('\n') || 'Nobody. Link yourself with `/simlink`.') + note)));
    },
  },
  {
    data: new SlashCommandBuilder().setName('atc').setDescription('Controllers and traffic at an airport (VATSIM/IVAO)')
      .addStringOption(o => o.setName('airport').setDescription('ICAO code').setRequired(true).setMaxLength(4)),
    async execute(i) {
      const icao = checkIcao(i.options.getString('airport'));
      const { clients, note } = await online();
      const atc = clients.filter(c => c.kind === 'atc' && c.callsign.startsWith(`${icao}_`));
      const count = key => clients.filter(c => c.kind === 'pilot' && c[key] === icao).length;
      await i.editReply(show(embed(`🗼 ${icao} online`, `${atc.slice(0, 25).map(describe).join('\n') || 'No controllers online.'}\n\n🛫 ${count('dep')} departures · 🛬 ${count('arr')} arrivals${note}`)));
    },
  },
  {
    data: new SlashCommandBuilder().setName('route').setDescription('Suggests a random route')
      .addStringOption(o => o.setName('aircraft').setDescription('Which aircraft?').setRequired(true).addChoices(Object.entries(AIRCRAFT).map(([value, a]) => ({ name: a.name, value }))))
      .addNumberOption(o => o.setName('hours').setDescription('Maximum duration?').setRequired(true).setMinValue(0.75).setMaxValue(18))
      .addStringOption(o => o.setName('start').setDescription('Departure airport (ICAO or IATA)').setMaxLength(4)),
    async execute(i) {
      const data = await airportData();
      const code = i.options.getString('aircraft'), plane = AIRCRAFT[code], from = i.options.getString('start');
      const start = from ? data.find(from) : null;
      if (from && !start) throw new UserError('I do not know that departure airport.');
      const r = findRoute(data.major, plane, i.options.getNumber('hours'), start);
      if (!r) throw new UserError('I cannot find a destination for that. Try more time or another aircraft.');
      const minutes = Math.round((r.nm / plane.kt + 0.5) * 60);
      const name = a => `**${a.icao}** ${a.name} :flag_${a.country.toLowerCase()}:`;
      await i.editReply(show(embed(`🎲 ${r.dep.icao} → ${r.arr.icao}`, `${name(r.dep)}\n${name(r.arr)}\n\n${plane.name} · ${Math.round(r.nm)} NM · about ${Math.floor(minutes / 60)} h ${minutes % 60} min\n[Plan in SimBrief](https://dispatch.simbrief.com/options/custom?orig=${r.dep.icao}&dest=${r.arr.icao}&type=${code})`)));
    },
  },
  {
    ephemeral: true,
    data: new SlashCommandBuilder().setName('groupflight').setDescription('Group flights')
      .addSubcommand(s => s.setName('new').setDescription('Plans a group flight')
        .addStringOption(o => o.setName('title').setDescription('Name of the flight').setRequired(true).setMaxLength(80))
        .addStringOption(o => o.setName('time').setDescription('German time (DD.MM.YYYY), e.g. 24.12.2026 19:30').setRequired(true))
        .addStringOption(o => o.setName('start').setDescription('ICAO').setRequired(true).setMaxLength(4))
        .addStringOption(o => o.setName('destination').setDescription('ICAO').setRequired(true).setMaxLength(4))
        .addStringOption(o => o.setName('aircraft').setDescription('e.g. A320 or any').setRequired(true).setMaxLength(40))
        .addStringOption(o => o.setName('route').setDescription('Routing').setMaxLength(900)))
      .addSubcommand(s => s.setName('cancel').setDescription('Cancels a group flight')
        .addIntegerOption(o => o.setName('number').setDescription('Flight number shown in the post').setRequired(true))),
    async execute(i) {
      if (i.options.getSubcommand() === 'cancel') {
        const f = get("SELECT * FROM flights WHERE id=? AND guild=? AND state<>'cancelled'", i.options.getInteger('number'), i.guildId);
        if (!f) throw new UserError('That flight does not exist.');
        if (f.host !== i.user.id && !isStaff(i.member)) throw new UserError('Only the host or the team can cancel this flight.');
        run("UPDATE flights SET state='cancelled' WHERE id=?", f.id);
        await i.guild.channels.cache.get(f.channel)?.messages.edit(f.message, flightMessage({ ...f, state: 'cancelled' })).catch(() => {});
        return i.editReply(`Group Flight #${f.id} cancelled.`);
      }
      const at = parseBerlin(i.options.getString('time'));
      if (!at) throw new UserError('Please enter the time like this: `24.12.2026 19:30`.');
      if (at < Date.now()) throw new UserError('That time has already passed.');
      const channel = settingChannel(i.guild, 'ch_events') ?? i.channel;
      const id = Number(run('INSERT INTO flights (guild,host,title,dep,arr,aircraft,route,at,channel) VALUES (?,?,?,?,?,?,?,?,?)', i.guildId, i.user.id,
        i.options.getString('title'), checkIcao(i.options.getString('start')), checkIcao(i.options.getString('destination')),
        i.options.getString('aircraft'), i.options.getString('route') ?? '', at, channel.id).lastInsertRowid);
      run('INSERT INTO flight_pilots VALUES (?,?)', id, i.user.id);
      try {
        const message = await channel.send(flightMessage(get('SELECT * FROM flights WHERE id=?', id)));
        run('UPDATE flights SET message=? WHERE id=?', message.id, id);
        await i.editReply(`Group Flight #${id} is set: ${message.url}`);
      } catch (err) {
        run('DELETE FROM flight_pilots WHERE flight=?', id);
        run('DELETE FROM flights WHERE id=?', id);
        throw err;
      }
    },
  },
];

async function joinOrLeave(i, action, id) {
  const f = get('SELECT * FROM flights WHERE id=? AND guild=?', Number(id), i.guildId);
  if (!f || f.state === 'cancelled' || f.at < Date.now()) {
    return i.reply({ content: 'You can no longer join or leave this flight.', flags: MessageFlags.Ephemeral });
  }
  if (action === 'join') run('INSERT OR IGNORE INTO flight_pilots VALUES (?,?)', f.id, i.user.id);
  else run('DELETE FROM flight_pilots WHERE flight=? AND user=?', f.id, i.user.id);
  await i.update(flightMessage(f));
}

async function remind(client) {
  for (const f of all("SELECT * FROM flights WHERE state='open' AND at<=?", Date.now() + 30 * 60_000)) {
    run("UPDATE flights SET state='reminded' WHERE id=?", f.id);
    if (f.at < Date.now() - 5 * 60_000) continue; // Bot war offline, zu spät zum Erinnern
    const users = all('SELECT user FROM flight_pilots WHERE flight=?', f.id).map(p => p.user).slice(0, 80);
    if (!users.length) continue;
    await client.channels.cache.get(f.channel)?.send({
      content: `⏰ **${f.title}** (${f.dep} → ${f.arr}) starts <t:${Math.floor(f.at / 1000)}:R>!\n${users.map(u => `<@${u}>`).join(' ')}`,
      allowedMentions: { users },
    }).catch(err => console.error('Reminder:', err.message));
  }
}

export default { commands, components: { gf: joinOrLeave }, jobs: [{ name: 'Group flights', every: 60_000, run: remind }] };

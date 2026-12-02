process.env.AVIBOT_DB = ':memory:';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Collection, PermissionsBitField, PermissionFlagsBits as P } from 'discord.js';

// Dynamisch, damit AVIBOT_DB vorher gesetzt ist
const { commands, components } = await import('../src/features/index.js');
const { getSetting, markSeen, setSetting } = await import('../src/db.js');
const { createLimiter, generatePassword, hashPassword, verifyPassword } = await import('../src/lib/password.js');
const { embed, parseBerlin, parseDuration, periodStart, show } = await import('../src/lib/util.js');
const { default: spotting, postWinners, standings } = await import('../src/features/spotting.js');
const { get, run } = await import('../src/db.js');
const { parseCsv, windComponents } = await import('../src/lib/airports.js');
const { alertConditions, describeWx, visibilityMeters } = await import('../src/lib/metar.js');
const { toCallsign } = await import('../src/features/live.js');
const { parseFeed } = await import('../src/features/community.js');
const { rankFor } = await import('../src/features/ranks.js');
const { findRoute, normalize } = await import('../src/features/sim.js');
const { options } = await import('../src/features/quiz.js');
const { assertCanWipe, buildServer, isHarmless, overwritesFor, wipeServer } = await import('../src/features/setup.js');
const { assertCanModerate } = await import('../src/features/moderation.js');
const { default: honeypot } = await import('../src/features/honeypot.js');

test('alle Befehle sind gültig und eindeutig', () => {
  const all = [...commands.values()].map(c => c.data.toJSON());
  assert.ok(all.length <= 100);
  for (const name of ['ban', 'softban', 'kick', 'timeout', 'warn', 'clear', 'setup', 'honeypot', 'metar', 'quiz', 'help', 'photo-leaderboard']) assert.ok(commands.has(name), name);
  for (const name of ['setup', 'role', 'rate', 'gf', 'quiz', 'verify']) assert.ok(components.has(name), name);
});

test('Passwort: Hash, Prüfung, Sperre', () => {
  const pw = generatePassword();
  assert.match(pw, /^\w{5}(-\w{5}){3}$/);
  const hash = hashPassword(pw);
  assert.ok(!hash.includes(pw));
  assert.ok(verifyPassword(pw, hash));
  assert.ok(!verifyPassword(`${pw}x`, hash));
  assert.ok(!verifyPassword('', ''));
  assert.ok(!verifyPassword('', undefined));
  let t = 0;
  const limiter = createLimiter(5, 1000, () => t);
  for (let n = 0; n < 5; n++) { assert.ok(!limiter.blocked('a')); limiter.fail('a'); }
  assert.ok(limiter.blocked('a'));
  assert.ok(!limiter.blocked('b'));
  t = 1001;
  assert.ok(!limiter.blocked('a'));
});

test('Zeitangaben', () => {
  assert.equal(parseDuration('10m'), 600_000);
  assert.equal(parseDuration('7d'), 604_800_000);
  for (const bad of ['0m', '10', 'abc', '-5m']) assert.equal(parseDuration(bad), null);
  assert.equal(parseBerlin('24.12.2026 19:30'), Date.UTC(2026, 11, 24, 18, 30));
  assert.equal(parseBerlin('01.07.2026 12:00'), Date.UTC(2026, 6, 1, 10));
  assert.equal(parseBerlin('31.02.2026 12:00'), null);
});

test('CSV mit Anführungszeichen', () => {
  assert.deepEqual(parseCsv('a,b\n"x, ""y""",2\r\n'), [{ a: 'x, "y"', b: '2' }]);
});

test('Windkomponenten', () => {
  assert.deepEqual(windComponents(90, 90, 10), { head: 10, cross: 0, side: 'right' });
  assert.equal(windComponents(90, 270, 10).head, -10);
  assert.deepEqual({ ...windComponents(360, 90, 10), head: 0 }, { head: 0, cross: 10, side: 'right' });
  assert.equal(windComponents(360, 270, 10).side, 'left');
});

test('METAR: Sicht, Wetter, Alarm', () => {
  assert.equal(visibilityMeters({ rawOb: 'METAR EDDF 021420Z AUTO 23003KT 9999 OVC015 05/02 Q1031 NOSIG' }), 10_000);
  assert.equal(visibilityMeters({ rawOb: 'METAR EDDF 021420Z 23003KT 0400 FG VV001 05/05 Q1031 BECMG 3000' }), 400);
  assert.equal(visibilityMeters({ rawOb: 'METAR KJFK 021451Z 23003KT 2SM BR OVC015', visib: 2 }), 3218);
  assert.equal(describeWx('-RA BR'), 'light rain, mist');
  assert.equal(describeWx('VCSH -SHRA'), 'showers nearby, light showery rain');
  assert.equal(describeWx('XYZ'), 'XYZ');
  const limits = { wind: 30, vis: 1000 };
  const calm = { rawOb: 'METAR EDDF 021420Z 23003KT 9999', wspd: 3, wdir: 230 };
  assert.deepEqual(Object.keys(alertConditions(calm, limits)), []);
  assert.deepEqual(Object.keys(alertConditions({ ...calm, wspd: 20, wgst: 35, wxString: '+TSRA' }, limits)), ['wind', 'ts']);
});

test('Flugnummer wird zum Rufzeichen', () => {
  assert.equal(toCallsign('lh 400'), 'DLH400');
  assert.equal(toCallsign('DLH400'), 'DLH400');
  assert.equal(toCallsign('d-aima'), 'D-AIMA');
});

test('News-Feed, auch mit nur einem Artikel', () => {
  const feed = parseFeed('<rss><channel><title>T</title><item><title><![CDATA[A &amp; B]]></title><link>https://x.de/1</link></item></channel></rss>');
  assert.deepEqual(feed.items, [{ title: 'A & B', link: 'https://x.de/1' }]);
  assert.deepEqual(parseFeed('<rss><channel><title>T</title><item><title>X</title><link>javascript:1</link></item></channel></rss>').items, []);
});

test('Ränge, Quiz-Antworten, markSeen', () => {
  assert.equal(rankFor(0).name, 'Student Pilot');
  assert.equal(rankFor(499).name, 'Student Pilot');
  assert.equal(rankFor(500).name, 'Private Pilot');
  assert.equal(rankFor(1e6).name, 'Captain');
  const o = options('a', ['a', 'b', 'b', 'c', 'd', 'e']);
  assert.equal(new Set(o).size, 4);
  assert.ok(o.includes('a'));
  assert.ok(markSeen('t', 'x'));
  assert.ok(!markSeen('t', 'x'));
});

test('VATSIM/IVAO und Routen', () => {
  const list = normalize({ pilots: [{ cid: 1, callsign: 'X' }], controllers: [{ cid: 2, facility: 0 }, { cid: 3, facility: 4, callsign: 'EDDF_TWR' }] }, undefined);
  assert.deepEqual(list.map(c => c.id), [1, 3]);
  const ap = (icao, lon, length = 9000) => ({ icao, lat: 50, lon, runways: [{ length }] });
  const plane = { kt: 450, range: 3000, runway: 6500 };
  const r = findRoute([ap('AAAA', 0), ap('BBBB', 10), ap('CCCC', 11, 3000)], plane, 2, ap('AAAA', 0));
  assert.equal(r.arr.icao, 'BBBB');
  assert.equal(findRoute([ap('AAAA', 0)], plane, 2), null);
});

test('Moderation beachtet die Rollen-Reihenfolge', () => {
  const who = (id, pos) => ({ id, roles: { highest: { pos, comparePositionTo: o => pos - o.pos } } });
  const i = { user: { id: 'mod' }, client: { user: { id: 'bot' } }, guild: { ownerId: 'owner' }, member: who('mod', 5) };
  assert.throws(() => assertCanModerate(i, who('peer', 5)));
  assert.throws(() => assertCanModerate(i, who('owner', 1)));
  assert.throws(() => assertCanModerate(i, who('mod', 5)));
  assert.doesNotThrow(() => assertCanModerate(i, who('x', 4)));
});

/** Kleiner Nachbau eines Discord-Servers, nur mit dem, was das Setup braucht. */
function fakeGuild(id) {
  let next = 100;
  const roles = new Collection(), channels = new Collection();
  const log = [];
  const guild = {
    id, name: 'Test', ownerId: 'owner', log, client: { user: { id: 'bot' } },
    roles: {
      cache: roles, everyone: { id }, fetch: async () => roles,
      create: async o => { const r = { ...o, id: String(next++), managed: false, editable: true, permissions: new PermissionsBitField(o.permissions) }; r.delete = async () => roles.delete(r.id); roles.set(r.id, r); return r; },
    },
    channels: {
      cache: channels, fetch: async () => channels,
      create: async o => {
        const messages = new Map();
        const c = {
          ...o, id: String(next++), parentId: o.parent ?? null, isTextBased: () => true,
          send: async m => { const x = { ...m, id: String(next++) }; messages.set(x.id, x); return x; },
          messages: { fetch: async mid => messages.get(mid) ?? Promise.reject(new Error('weg')) },
        };
        c.delete = async () => channels.delete(c.id);
        channels.set(c.id, c);
        return c;
      },
    },
    autoModerationRules: { fetch: async () => new Collection(), create: async () => {} },
    members: { ban: async u => log.push(`ban ${u}`), unban: async u => log.push(`unban ${u}`) },
  };
  return guild;
}

test('Setup legt alles an, ist wiederholbar und schützt Team-Kanäle und Rollen', async () => {
  const g = fakeGuild('g1');
  // Gleichnamige Fallen: Rolle mit Adminrechten und öffentlicher "mod-log"
  await g.roles.create({ name: 'Pilot', permissions: [P.Administrator] });
  await g.channels.create({ name: '📋・mod-log', type: 0 });
  const first = await buildServer(g);
  assert.ok(first.channels > 25 && first.roles === 11, JSON.stringify(first));
  const second = await buildServer(g);
  assert.deepEqual([second.channels, second.roles], [0, 0]);
  assert.ok(isHarmless(g.roles.cache.get(getSetting('g1', 'role_pilot'))));
  const modlog = g.channels.cache.get(getSetting('g1', 'ch_modlog'));
  assert.ok(modlog.permissionOverwrites.some(o => o.id === 'g1' && o.deny?.includes(P.ViewChannel)));
  assert.equal(g.channels.cache.filter(c => c.name === '⚠️・do-not-type').size, 1);
});

test('Neuaufbau löscht alles außer verwalteten Rollen und baut wieder auf', async () => {
  const g = fakeGuild('g3');
  await g.channels.create({ name: 'alt', type: 0 });
  await g.roles.create({ name: 'Alt' });
  const bot = await g.roles.create({ name: 'AviBot' });
  bot.managed = true;
  await buildServer(g);
  const stuck = await g.channels.create({ name: 'community-regeln', type: 0 });
  stuck.delete = async () => { throw new Error('Community'); };
  const problems = await wipeServer(g);
  assert.equal(problems.length, 1);
  assert.deepEqual(g.channels.cache.map(c => c.name), ['community-regeln']);
  assert.deepEqual(g.roles.cache.map(r => r.name), ['AviBot']);
  assert.equal(getSetting('g3', 'ch_modlog'), null);
  assert.equal(getSetting('g3', 'squawk'), 'an');
  assert.ok((await buildServer(g)).channels > 25);
});

test('Vor dem Löschen: Abbruch bei fehlenden Rechten oder zu hohen Rollen', () => {
  const role = (id, editable) => [id, { id, name: id, managed: false, editable }];
  const guild = (perms, ...roles) => ({ id: 'g', roles: { cache: new Collection(roles) }, members: { me: { roles: { botRole: { permissions: new PermissionsBitField(perms) } } } } });
  assert.throws(() => assertCanWipe(guild([], role('a', true))), /missing permissions/);
  assert.throws(() => assertCanWipe(guild([P.Administrator], role('a', false))), /above mine/);
  assert.doesNotThrow(() => assertCanWipe(guild([P.Administrator], role('a', true))));
});

test('Setup löscht nur mit Serverbesitz, Passwort und Bestätigung', async () => {
  process.env.SETUP_PASSWORD_HASH = hashPassword('richtig');
  const attempt = (user, password, confirm) => {
    const guild = { id: 'g4', ownerId: 'owner', channels: { cache: new Collection() }, roles: { fetch: async () => { throw new Error('WEITER'); } } };
    return components.get('setup')({
      guild, guildId: 'g4', user: { id: user }, deferReply: async () => {}, editReply: async () => {},
      fields: { getTextInputValue: k => ({ password, confirm })[k] },
    });
  };
  await assert.rejects(attempt('admin', 'richtig', 'DELETE'), /server owner/);
  await assert.rejects(attempt('owner', 'falsch', 'DELETE'), /Wrong password/);
  await assert.rejects(attempt('owner', 'richtig', 'yes'), /Cancelled/);
  await assert.rejects(attempt('owner', 'richtig', 'delete'), /WEITER/);
});

const textOf = payload => JSON.stringify(payload.components.map(c => c.toJSON()));

test('Karten sind gültige Components V2 und bleiben unter 4000 Zeichen', () => {
  const card = embed('T [x]', 'd'.repeat(5000)).setURL('https://x.de').setImage('attachment://a.jpg').setThumbnail('https://x.de/a.png').setFooter({ text: 'f' }).setTimestamp()
    .addFields({ name: 'n', value: 'v'.repeat(900) });
  const payload = show(card, { content: 'Hello' });
  assert.equal(payload.flags, 1 << 15);
  assert.ok(!('embeds' in payload) && !('content' in payload));
  let length = 0;
  const walk = c => { length += c.content?.length ?? 0; (c.components ?? []).forEach(walk); };
  payload.components.map(c => c.toJSON()).forEach(walk);
  assert.ok(length > 3000 && length <= 4000, String(length));
});

test('Woche und Monat beginnen um 0 Uhr deutscher Zeit, auch bei Zeitumstellung', () => {
  const wednesday = Date.UTC(2026, 11, 2, 12);
  assert.equal(periodStart('week', wednesday), Date.UTC(2026, 10, 29, 23));
  assert.equal(periodStart('month', wednesday), Date.UTC(2026, 10, 30, 23));
  assert.equal(periodStart('week', Date.UTC(2026, 2, 29, 12)), Date.UTC(2026, 2, 22, 23));
  assert.equal(periodStart('month', Date.UTC(2026, 3, 1, 0)), Date.UTC(2026, 2, 31, 22));
});

test('Foto: Upload, Bewertung, Limit und Bestenliste', async () => {
  const g = fakeGuild('g5');
  const upload = await g.channels.create({ name: 'upload' }), spots = await g.channels.create({ name: 'spots' }), board = await g.channels.create({ name: 'board' });
  setSetting('g5', 'ch_upload', upload.id);
  setSetting('g5', 'ch_spotting', spots.id);
  setSetting('g5', 'ch_leaderboard', board.id);
  const sent = { upload: [], spots: [], board: [] };
  for (const [name, c] of Object.entries({ upload, spots, board })) {
    const send = c.send;
    c.send = async m => { sent[name].push(m); return { ...await send(m), url: 'https://discord.com/x', delete: async () => {} }; };
  }
  let deleted = 0;
  const photo = { contentType: 'image/png', size: 10, url: 'data:image/png;base64,AAAA' };
  const post = (attachments, channelId = upload.id) => spotting.events.messageCreate({
    guild: g, channelId, channel: upload, author: { id: 'anna', bot: false, toString: () => '<@anna>' }, content: 'Nice  one',
    member: { id: 'anna', guild: g, roles: { cache: new Collection(), add: async () => {}, remove: async () => {} } },
    attachments: new Collection(attachments.map((a, n) => [n, a])), delete: async () => { deleted++; },
  });
  await post([photo], 'elsewhere');
  assert.equal(sent.spots.length + deleted, 0);
  await post([]);
  assert.match(sent.upload[0].content, /photos only/);
  await post([photo, photo]);
  assert.equal(sent.spots.length, 2);
  assert.match(textOf(sent.spots[0]), /“Nice one”/);
  assert.equal(JSON.stringify(sent.spots[0].components[0].toJSON()).match(/rate:\d+:/g).length, 10);
  await post([photo, photo]);
  assert.equal(sent.spots.length, 3);
  assert.match(sent.upload[1].content, /at most 3/);
  assert.equal(deleted, 3);

  // Fehlgeschlagener Upload: Original bleibt, kein Eintrag, kein Verbrauch vom Limit
  const used = () => get("SELECT COUNT(*) n FROM seen WHERE kind='photo' AND key LIKE 'g5:anna:%' AND at>0").n;
  run("UPDATE seen SET at=0 WHERE kind='photo'");
  const ok = spots.send;
  spots.send = async () => { throw new Error('kaputt'); };
  await post([photo]);
  spots.send = ok;
  assert.equal(deleted, 3);
  assert.equal(used(), 0);
  assert.equal(get("SELECT COUNT(*) n FROM spots WHERE guild='g5'").n, 3);

  const id = /rate:(\d+):1"/.exec(textOf(sent.spots[0]))[1];
  const click = async (user, score) => {
    const log = {};
    await components.get('rate')({
      guildId: 'g5', user: { id: user }, reply: async m => { log.reply = m.content; }, update: async m => { log.update = textOf(m); }, followUp: async m => { log.followUp = m.content; },
    }, id, String(score));
    return log;
  };
  assert.match((await click('anna', 10)).reply, /your own/);
  assert.ok((await click('ben', 11)).reply);
  await click('ben', 4);
  assert.match((await click('cleo', 9)).update, /13 points/);
  const changed = await click('ben', 10);
  assert.match(changed.update, /9\.5\*\* average · 2 ratings · \*\*19 points/);
  assert.match(changed.followUp, /10\/10/);
  assert.equal(standings('g5', 0, Date.now() + 1)[0].points, 19);

  // Vorwoche (23. bis 29. November) und Vormonat werden je einmal gemeldet
  run('UPDATE spot_ratings SET at=? WHERE spot=?', Date.UTC(2026, 10, 25), Number(id));
  const client = { guilds: { cache: new Collection([['g5', g]]) } };
  const now = Date.UTC(2026, 11, 2, 12);
  await postWinners(client, now);
  await postWinners(client, now);
  assert.equal(sent.board.length, 2);
  assert.match(textOf(sent.board[0]), /of the week.*Congratulations, <@anna>.*19 points/);
  assert.match(textOf(sent.board[1]), /of the month/);

  // Löschen: nur eigene Fotos oder Team, Punkte weg, Limit bleibt verbraucht
  await post([photo, photo, photo]);
  assert.equal(used(), 3);
  const exists = n => Boolean(get('SELECT 1 x FROM spots WHERE id=?', Number(n)));
  const remove = (user, n, perms = []) => commands.get('deletespot').execute({
    guildId: 'g5', guild: g, user: { id: user }, member: { permissions: new PermissionsBitField(perms) }, options: { getInteger: () => Number(n) }, editReply: async () => {},
  });
  await assert.rejects(remove('ben', id), /not your spot/);
  spots.messages.delete = async () => { throw Object.assign(new Error('Missing Permissions'), { code: 50013 }); };
  await assert.rejects(remove('anna', id), /Missing Permissions/);
  assert.ok(exists(id));
  spots.messages.delete = async () => { throw Object.assign(new Error('Unknown Message'), { code: 10008 }); };
  await remove('anna', id);
  assert.ok(!exists(id));
  assert.deepEqual(standings('g5', 0, Date.now() + 1), []);
  const rows = () => get("SELECT MAX(id) id, COUNT(*) n FROM spots WHERE guild='g5'");
  await remove('mod', rows().id, [P.ModerateMembers]);
  const before = rows();
  await post([photo]);
  assert.equal(rows().n, before.n);

  // Direkt in Discord gelöscht, einzeln und gesammelt
  const messageOf = n => ({ id: get('SELECT message FROM spots WHERE id=?', n).message });
  await spotting.events.messageDelete({ id: 'unbekannt' });
  assert.equal(rows().n, before.n);
  await spotting.events.messageDelete(messageOf(rows().id));
  await spotting.events.messageDeleteBulk(new Collection([['1', messageOf(rows().id)]]));
  assert.equal(rows().n, before.n - 2);
});

test('Nur Verifizierte sehen gesperrte Kanäle', () => {
  const ids = { everyone: 'e', verified: 'v', mod: 'm', bot: 'b' };
  const of = (access, id) => overwritesFor(access, ids).find(o => o.id === id);
  for (const access of ['read', 'open', 'team']) assert.ok(of(access, 'e').deny.includes(P.ViewChannel), access);
  assert.ok(of('public', 'e').allow.includes(P.ViewChannel));
  assert.ok(of('open', 'v').allow.includes(P.ViewChannel));
  assert.ok(of('read', 'v').deny.includes(P.SendMessages));
  assert.equal(of('team', 'v'), undefined);
});

test('Honeypot: legt den Kanal an, softbannt Spammer, verschont Team und andere Kanäle', async () => {
  const g = fakeGuild('g2');
  await honeypot.ready(g);
  await honeypot.ready(g);
  assert.equal(g.channels.cache.size, 1);
  const channelId = getSetting('g2', 'ch_honeypot');
  const msg = (id, perms = [], channel = channelId) => ({ guild: g, channelId: channel, author: { id, bot: false }, member: { permissions: new PermissionsBitField(perms) } });
  const fire = honeypot.events.messageCreate;
  await fire(msg('mod', [P.ModerateMembers]));
  await fire(msg('owner'));
  await fire(msg('user', [], 'anderer'));
  assert.deepEqual(g.log, []);
  await fire(msg('spam'));
  assert.deepEqual(g.log, ['ban spam', 'unban spam']);
  setSetting('g2', 'honeypot', 'aus');
  await fire(msg('spam2'));
  assert.equal(g.log.length, 2);
  // Gelöschter Kanal wird beim nächsten Start ersetzt
  setSetting('g2', 'honeypot', 'softban');
  g.channels.cache.clear();
  await honeypot.ready(g);
  assert.equal(g.channels.cache.size, 1);
});

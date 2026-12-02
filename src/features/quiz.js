import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { airportData } from '../lib/airports.js';
import { getJson, request } from '../lib/http.js';
import { embed, show, pick, shuffle } from '../lib/util.js';
import { addXp } from './ranks.js';

const DURATION = 30_000;
// Anzeigename -> Artikel in der englischen Wikipedia (liefert das Foto)
const AIRCRAFT = {
  'Airbus A220': 'Airbus_A220', 'Airbus A300': 'Airbus_A300', 'Airbus A310': 'Airbus_A310', 'Airbus A330': 'Airbus_A330',
  'Airbus A340': 'Airbus_A340', 'Airbus A350': 'Airbus_A350', 'Airbus A380': 'Airbus_A380', 'Airbus A400M': 'Airbus_A400M_Atlas',
  'Airbus Beluga': 'Airbus_Beluga', 'Antonov An-124': 'Antonov_An-124_Ruslan', 'Antonov An-225': 'Antonov_An-225_Mriya',
  'Boeing 707': 'Boeing_707', 'Boeing 717': 'Boeing_717', 'Boeing 727': 'Boeing_727', 'Boeing 747': 'Boeing_747', 'Boeing 757': 'Boeing_757',
  'Boeing 767': 'Boeing_767', 'Boeing 777': 'Boeing_777', 'Boeing 787': 'Boeing_787_Dreamliner', 'Boeing C-17': 'Boeing_C-17_Globemaster_III',
  'Concorde': 'Concorde', 'Tupolev Tu-144': 'Tupolev_Tu-144', 'Tupolev Tu-154': 'Tupolev_Tu-154', 'ATR 72': 'ATR_72', 'Dash 8': 'De_Havilland_Canada_Dash_8',
  'Saab 340': 'Saab_340', 'Fokker 100': 'Fokker_100', 'Lockheed L-1011': 'Lockheed_L-1011_TriStar', 'Douglas DC-3': 'Douglas_DC-3',
  'McDonnell Douglas MD-11': 'McDonnell_Douglas_MD-11', 'BAe 146': 'British_Aerospace_146', 'Junkers Ju 52': 'Junkers_Ju_52',
  'Cessna 172': 'Cessna_172', 'Cirrus SR22': 'Cirrus_SR22', 'Pilatus PC-12': 'Pilatus_PC-12', 'C-130 Hercules': 'Lockheed_C-130_Hercules',
  'SR-71 Blackbird': 'Lockheed_SR-71_Blackbird', 'F-16': 'General_Dynamics_F-16_Fighting_Falcon', 'Eurofighter Typhoon': 'Eurofighter_Typhoon', 'A-10': 'Fairchild_Republic_A-10_Thunderbolt_II',
};
const ALPHABET = ['Alfa', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India', 'Juliett', 'Kilo', 'Lima', 'Mike', 'November',
  'Oscar', 'Papa', 'Quebec', 'Romeo', 'Sierra', 'Tango', 'Uniform', 'Victor', 'Whiskey', 'X-ray', 'Yankee', 'Zulu'];

export const options = (right, pool) => shuffle([right, ...shuffle([...new Set(pool)].filter(x => x !== right)).slice(0, 3)]);

async function aircraftQuestion() {
  const name = pick(Object.keys(AIRCRAFT));
  const page = AIRCRAFT[name];
  const { thumbnail } = await getJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${page}`, 3_600_000);
  if (!thumbnail?.source) throw new Error(`No photo for ${name}`);
  // Selbst hochladen, denn der Original-Dateiname verrät die Antwort
  const image = Buffer.from(await (await request(thumbnail.source)).arrayBuffer());
  return {
    text: 'Which aircraft is this?', right: name, choices: options(name, Object.keys(AIRCRAFT)),
    file: new AttachmentBuilder(image, { name: 'quiz.jpg' }), source: `[Photo and info: Wikipedia](https://en.wikipedia.org/wiki/${page})`,
  };
}

async function icaoQuestion() {
  const large = (await airportData()).major.filter(a => a.size === 'large_airport' && a.city);
  const a = pick(large);
  const label = x => `${x.name}`.slice(0, 75);
  return { text: `Which airport has the ICAO code **${a.icao}**?`, right: label(a), choices: options(label(a), large.map(label)) };
}

async function alphabetQuestion() {
  const word = pick(ALPHABET);
  return { text: `What is **${word[0]}** in the phonetic alphabet?`, right: word, choices: options(word, ALPHABET) };
}

const MAKERS = { aircraft: aircraftQuestion, icao: icaoQuestion, alphabet: alphabetQuestion };
const rounds = new Map(); // Nachrichten-ID -> Runde
const activeChannels = new Set();

const buttons = (q, reveal) => new ActionRowBuilder().addComponents(q.choices.map((c, n) =>
  new ButtonBuilder().setCustomId(`quiz:${n}`).setLabel(c).setDisabled(reveal)
    .setStyle(reveal && c === q.right ? ButtonStyle.Success : ButtonStyle.Secondary)));

async function finish(message, round) {
  rounds.delete(message.id);
  const { q, answers } = round;
  const winners = [...answers.values()].filter(a => a.choice === q.right);
  await message.edit(show(embed('🧠 Quiz over', `${q.text}\n\n✅ **${q.right}**\n${winners.length ? `Correct: ${winners.map(w => w.member).join(', ').slice(0, 1500)}` : 'Nobody got it right.'}${q.source ? `\n${q.source}` : ''}`)
      .setImage(q.file ? 'attachment://quiz.jpg' : null), { components: [buttons(q, true)], allowedMentions: { parse: [] } }));
  for (const w of winners) await addXp(w.member, 20, message.channel);
}

export default {
  commands: [{
    data: new SlashCommandBuilder().setName('quiz').setDescription('Starts a quiz round for everyone')
      .addStringOption(o => o.setName('type').setDescription('Which questions?').addChoices(
        { name: 'Aircraft by photo', value: 'aircraft' }, { name: 'ICAO codes', value: 'icao' }, { name: 'Phonetic alphabet', value: 'alphabet' })),
    async execute(i) {
      if (activeChannels.has(i.channelId)) return i.editReply('A round is already running here.');
      activeChannels.add(i.channelId);
      try {
        const q = await MAKERS[i.options.getString('type') ?? 'aircraft']().catch(err => {
          console.error('Quiz question:', err.message);
          return icaoQuestion(); // Wikipedia nicht erreichbar: lieber eine andere Frage als keine
        });
        const message = await i.editReply(show(embed('🧠 Quiz', `${q.text}\n\nEnds: <t:${Math.floor((Date.now() + DURATION) / 1000)}:R>`).setImage(q.file ? 'attachment://quiz.jpg' : null), { files: q.file ? [q.file] : [], components: [buttons(q, false)] }));
        const round = { q, answers: new Map() };
        rounds.set(message.id, round);
        setTimeout(() => finish(message, round).catch(err => console.error('Quiz:', err.message)).finally(() => activeChannels.delete(i.channelId)), DURATION);
      } catch (err) {
        activeChannels.delete(i.channelId);
        throw err;
      }
    },
  }],
  components: {
    async quiz(i, n) {
      const round = rounds.get(i.message.id);
      const reply = content => i.reply({ content, flags: MessageFlags.Ephemeral });
      if (!round) return reply('This round is over.');
      if (round.answers.has(i.user.id)) return reply('You have already answered.');
      const choice = round.q.choices[Number(n)];
      round.answers.set(i.user.id, { choice, member: i.member });
      await reply(`Locked in: **${choice}**`);
    },
  },
};

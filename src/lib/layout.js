// Aufbau des Servers. Namen kannst du hier vor dem ersten /setup frei ändern.
import { ChannelType, PermissionFlagsBits as P } from 'discord.js';

export const RANKS = [
  { key: 'rank_0', name: 'Student Pilot', xp: 0, color: 0x95a5a6 },
  { key: 'rank_1', name: 'Private Pilot', xp: 500, color: 0x2ecc71 },
  { key: 'rank_2', name: 'Second Officer', xp: 1500, color: 0x1abc9c },
  { key: 'rank_3', name: 'First Officer', xp: 4000, color: 0x3498db },
  { key: 'rank_4', name: 'Senior First Officer', xp: 8000, color: 0x9b59b6 },
  { key: 'rank_5', name: 'Captain', xp: 15000, color: 0xf1c40f },
];

export const INTERESTS = [
  { key: 'role_pilot', name: 'Pilot', emoji: '🧑‍✈️' },
  { key: 'role_spotter', name: 'Spotter', emoji: '📸' },
  { key: 'role_simmer', name: 'Simmer', emoji: '🎮' },
];

export const MOD_ROLE = {
  key: 'role_mod', name: 'Tower (Mod)', color: 0xe74c3c, hoist: true,
  permissions: [P.KickMembers, P.BanMembers, P.ModerateMembers, P.ManageMessages],
};

export const VERIFIED_ROLE = { key: 'role_verified', name: 'Verified', color: 0x2ecc71 };

export const HONEYPOT_NAME = '⚠️・do-not-type';

// Diese Rechte braucht der Bot
export const BOT_PERMISSIONS = [
  P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles, P.ReadMessageHistory, P.ManageMessages, P.ManageChannels, P.ManageRoles,
  P.ManageGuild, P.KickMembers, P.BanMembers, P.ModerateMembers, P.CreatePublicThreads, P.CreatePrivateThreads,
];

const text = (key, name, topic, access = 'open') => ({ key, name, topic, access, type: ChannelType.GuildText });
const voice = (key, name) => ({ key, name, access: 'open', type: ChannelType.GuildVoice });

// access: public = alle lesen, read = Verifizierte lesen, open = Verifizierte schreiben, team = nur Team
// Der Honeypot kommt automatisch in die erste Kategorie.
export const CATEGORIES = [
  { key: 'cat_info', name: '🛫・terminal', access: 'public', channels: [
    text('ch_news', '📰・news', 'Automatic aviation news', 'read'),
    text('ch_announce', '📢・announcements', 'Server updates', 'read'),
    text('ch_instagram', '📸・instagram', 'Our Instagram posts', 'read'),
    text('ch_verify', '✅・verify', 'Unlock the server here', 'public'),
    text('ch_rules', '📜・rules', 'Please read once', 'read'),
    text('ch_welcome', '👋・welcome', 'New members', 'public'),
    text('ch_verified', '🎉・verified-welcome', 'Boarding passes for verified members', 'read'),
    text('ch_roles', '🎨・roles', 'Choose your interests', 'read'),
    text('ch_leaderboard', '🏆・photo-leaderboard', 'Best photographers of the week and month', 'read'),
  ] },
  { key: 'cat_talk', name: '💬・lounge', access: 'open', channels: [
    text('ch_general', '💬・general', 'Everything about flying'),
    text('ch_offtopic', '🎲・off-topic', 'Everything else'),
    text('ch_quiz', '🧠・quiz', 'Guess aircraft with /quiz'),
    text('ch_bot', '🤖・bot-commands', 'Place for commands'),
  ] },
  { key: 'cat_ops', name: '📡・flight-ops', access: 'open', channels: [
    text('ch_weather', '🌦️・weather', 'Look up METAR and TAF'),
    text('ch_alerts', '🚨・alerts', 'Weather and squawk alerts', 'read'),
    text('ch_flights', '✈️・live-flights', 'Track flights with /flight'),
  ] },
  { key: 'cat_spot', name: '📷・spotting', access: 'open', channels: [
    text('ch_upload', '📤・photo-upload', 'Drop your photos here, the bot posts them for rating'),
    text('ch_spotting','📷・spots', 'Rate photos from 1 to 10', 'read'),
    text('ch_spottalk', '🔭・spotter-talk', 'Locations, cameras, sightings'),
  ] },
  { key: 'cat_sim', name: '🎮・simulator', access: 'open', channels: [
    text('ch_events', '🗓️・group-flights', 'Group flights', 'read'),
    text('ch_sim', '🎮・sim-talk', 'MSFS, X-Plane, VATSIM, IVAO'),
  ] },
  { key: 'cat_voice', name: '🎧・radio', access: 'open', channels: [
    voice('vc_lounge', '🎧・lounge'), voice('vc_cockpit', '🧑‍✈️・cockpit'), voice('vc_group', '🛩️・group-flight'),
  ] },
  { key: 'cat_team', name: '🗼・tower', access: 'team', channels: [
    text('ch_team', '🔒・team-chat', 'Team only', 'team'),
    text('ch_modlog', '📋・mod-log', 'Log of all moderation actions', 'team'),
  ] },
];

export const RULES = [
  '**1.** Be friendly and respectful. No insults, no discrimination.',
  '**2.** No spam, no advertising, no outside invite links.',
  '**3.** Only post your own photos or credit the source.',
  '**4.** No speculation about victims or blame after accidents.',
  '**5.** Follow the law and airport rules when spotting.',
  '**6.** Bot data is for information only, not for real flight planning.',
  '**7.** Do not write in ⚠️・do-not-type or you will be removed automatically.',
].join('\n');

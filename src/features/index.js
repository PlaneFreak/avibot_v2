import community from './community.js';
import honeypot from './honeypot.js';
import live from './live.js';
import moderation from './moderation.js';
import quiz from './quiz.js';
import ranks from './ranks.js';
import setup from './setup.js';
import sim from './sim.js';
import spotting from './spotting.js';
import weather from './weather.js';

export const features = [moderation, honeypot, setup, weather, live, spotting, sim, quiz, ranks, community];
export const commands = new Map(features.flatMap(f => f.commands ?? []).map(c => [c.data.name, c]));
export const components = new Map(features.flatMap(f => Object.entries(f.components ?? {})));
export const jobs = features.flatMap(f => f.jobs ?? []);

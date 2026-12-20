/**
 * Logo lookup for tracked apps, games and websites.
 *
 * Websites use their favicon. Known desktop apps/games map to the official
 * site's favicon too (Rockstar's R* for GTA V, Valorant's site icon, and so
 * on), which stays stable without bundling brand assets. Anything unknown
 * gets a clean initial-letter tile instead of a broken image.
 */

const KNOWN_DOMAINS: Record<string, string> = {
  // games
  gta5: 'rockstargames.com',
  gtav: 'rockstargames.com',
  gta: 'rockstargames.com',
  grandtheftauto: 'rockstargames.com',
  grandtheftautov: 'rockstargames.com',
  valorant: 'playvalorant.com',
  minecraft: 'minecraft.net',
  javaw: 'minecraft.net',
  fortnite: 'fortnite.com',
  roblox: 'roblox.com',
  steam: 'store.steampowered.com',
  epicgames: 'epicgames.com',
  epicgameslauncher: 'epicgames.com',
  bgmi: 'battlegroundsmobileindia.com',
  pubg: 'pubg.com',
  battlegrounds: 'pubg.com',
  freefire: 'ff.garena.com',
  garenafreefire: 'ff.garena.com',
  apexlegends: 'ea.com',
  r5apex: 'ea.com',
  cs2: 'counter-strike.net',
  counterstrike: 'counter-strike.net',
  counterstrike2: 'counter-strike.net',
  dota2: 'dota2.com',
  dota: 'dota2.com',
  leagueoflegends: 'leagueoflegends.com',
  leagueclient: 'leagueoflegends.com',
  genshinimpact: 'genshin.hoyoverse.com',
  genshin: 'genshin.hoyoverse.com',
  rocketleague: 'rocketleague.com',
  fallguys: 'fallguys.com',
  amongus: 'innersloth.com',
  fifa: 'ea.com',
  eafc: 'ea.com',
  chess: 'chess.com',
  lichess: 'lichess.org',
  // browsers
  chrome: 'google.com',
  googlechrome: 'google.com',
  msedge: 'microsoft.com',
  edge: 'microsoft.com',
  microsoftedge: 'microsoft.com',
  firefox: 'mozilla.org',
  brave: 'brave.com',
  opera: 'opera.com',
  arc: 'arc.net',
  // chat / social
  discord: 'discord.com',
  telegram: 'telegram.org',
  whatsapp: 'whatsapp.com',
  instagram: 'instagram.com',
  twitter: 'x.com',
  x: 'x.com',
  reddit: 'reddit.com',
  twitch: 'twitch.tv',
  slack: 'slack.com',
  zoom: 'zoom.us',
  teams: 'microsoft.com',
  msteams: 'microsoft.com',
  microsoftteams: 'microsoft.com',
  // media
  spotify: 'open.spotify.com',
  youtube: 'youtube.com',
  netflix: 'netflix.com',
  vlc: 'videolan.org',
  primevideo: 'primevideo.com',
  hotstar: 'hotstar.com',
  // dev tools
  code: 'code.visualstudio.com',
  vscode: 'code.visualstudio.com',
  visualstudiocode: 'code.visualstudio.com',
  cursor: 'cursor.com',
  github: 'github.com',
  gitlab: 'gitlab.com',
  intellij: 'jetbrains.com',
  idea64: 'jetbrains.com',
  pycharm: 'jetbrains.com',
  pycharm64: 'jetbrains.com',
  webstorm: 'jetbrains.com',
  webstorm64: 'jetbrains.com',
  androidstudio: 'developer.android.com',
  studio64: 'developer.android.com',
  docker: 'docker.com',
  postman: 'postman.com',
  jupyter: 'jupyter.org',
  anaconda: 'anaconda.com',
  python: 'python.org',
  nodejs: 'nodejs.org',
  node: 'nodejs.org',
  replit: 'replit.com',
  codepen: 'codepen.io',
  vercel: 'vercel.com',
  netlify: 'netlify.com',
  figma: 'figma.com',
  blender: 'blender.org',
  unity: 'unity.com',
  unrealeditor: 'unrealengine.com',
  unrealengine: 'unrealengine.com',
  obs: 'obsproject.com',
  obs64: 'obsproject.com',
  // productivity / study
  notion: 'notion.so',
  obsidian: 'obsidian.md',
  anki: 'ankiweb.net',
  canva: 'canva.com',
  todoist: 'todoist.com',
  ticktick: 'ticktick.com',
  word: 'microsoft.com',
  winword: 'microsoft.com',
  excel: 'microsoft.com',
  powerpoint: 'microsoft.com',
  powerpnt: 'microsoft.com',
  onenote: 'microsoft.com',
  outlook: 'microsoft.com',
  gmail: 'mail.google.com',
  googledocs: 'docs.google.com',
  docs: 'docs.google.com',
  googledrive: 'drive.google.com',
  drive: 'drive.google.com',
  googlemeet: 'meet.google.com',
  meet: 'meet.google.com',
  googleclassroom: 'classroom.google.com',
  classroom: 'classroom.google.com',
  chatgpt: 'chatgpt.com',
  claude: 'claude.ai',
  gemini: 'gemini.google.com',
  perplexity: 'perplexity.ai',
  // learning sites
  leetcode: 'leetcode.com',
  codeforces: 'codeforces.com',
  codechef: 'codechef.com',
  hackerrank: 'hackerrank.com',
  geeksforgeeks: 'geeksforgeeks.org',
  gfg: 'geeksforgeeks.org',
  udemy: 'udemy.com',
  coursera: 'coursera.org',
  khanacademy: 'khanacademy.org',
  duolingo: 'duolingo.com',
  stackoverflow: 'stackoverflow.com',
  mdn: 'developer.mozilla.org',
  w3schools: 'w3schools.com',
  wikipedia: 'wikipedia.org',
  wolframalpha: 'wolframalpha.com',
  // shopping / misc
  amazon: 'amazon.in',
  flipkart: 'flipkart.com',
  photoshop: 'adobe.com',
  illustrator: 'adobe.com',
  premierepro: 'adobe.com',
  aftereffects: 'adobe.com',
  davinciresolve: 'blackmagicdesign.com',
  resolve: 'blackmagicdesign.com',
  capcut: 'capcut.com',
};

const DOMAIN_PATTERN = /^(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?:[/?#].*)?$/i;

export function normalizeAppName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/^.*[\\/]/, '')
    .replace(/\.exe$/i, '')
    .replace(/[^a-z0-9]+/g, '');
}

/** Favicon URL for a tracked name, or null when no logo is known. */
export function appIconUrl(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return null;

  const domainMatch = trimmed.match(DOMAIN_PATTERN);
  if (domainMatch && !trimmed.includes(' ') && !/\.exe$/i.test(trimmed)) {
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domainMatch[1])}&sz=64`;
  }

  const key = normalizeAppName(trimmed);
  const domain = KNOWN_DOMAINS[key];
  if (domain) {
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`;
  }

  // Loose match: "GTA V (Steam)", "Valorant - Riot", "Code - OSS" etc.
  for (const [known, knownDomain] of Object.entries(KNOWN_DOMAINS)) {
    if (known.length >= 4 && key.includes(known)) {
      return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(knownDomain)}&sz=64`;
    }
  }
  return null;
}

const TILE_COLORS = ['#606c38', '#c66b3d', '#4a6c86', '#7a5c8f', '#a34a5e', '#3e7a6b', '#8a6d2f', '#54607a'];

/** Stable tile color + initial for the no-logo fallback. */
export function appTile(name: string): { letter: string; color: string } {
  const clean = name.trim().replace(/^.*[\\/]/, '').replace(/\.exe$/i, '');
  const letter = (clean.match(/[a-z0-9]/i)?.[0] ?? '?').toUpperCase();
  let hash = 0;
  for (let i = 0; i < clean.length; i += 1) hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  return { letter, color: TILE_COLORS[hash % TILE_COLORS.length] };
}

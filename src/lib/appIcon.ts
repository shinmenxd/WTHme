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

// Require an alphabetic TLD so version-like names ("Python3.11") are not
// mistaken for domains.
const DOMAIN_PATTERN = /^(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})(?:[/?#].*)?$/i;

const MAX_KNOWN_LENGTH = Math.max(...Object.keys(KNOWN_DOMAINS).map((known) => known.length));

function faviconUrl(domain: string): string {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`;
}

export function normalizeAppName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/^.*[\\/]/, '')
    .replace(/\.exe$/i, '')
    .replace(/[^a-z0-9]+/g, '');
}

/**
 * Split a tracked name into lowercase word tokens, breaking on
 * punctuation, camelCase and letter/digit boundaries:
 * "PlayGTAV" -> ["play", "gtav"], "VALORANT-Win64-Shipping" ->
 * ["valorant", "win", "64", "shipping"], "GTA V (Steam)" ->
 * ["gta", "v", "steam"].
 */
function tokenizeAppName(name: string): string[] {
  return name
    .trim()
    .replace(/^.*[\\/]/, '')
    .replace(/\.exe$/i, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-zA-Z])([0-9])/g, '$1 $2')
    .replace(/([0-9])([a-zA-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Favicon URL for a tracked name, or null when no logo is known. */
export function appIconUrl(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return null;

  // Known apps first, so "Node.js" resolves to nodejs.org instead of
  // being read as the domain node.js.
  const key = normalizeAppName(trimmed);
  const domain = KNOWN_DOMAINS[key];
  if (domain) return faviconUrl(domain);

  const domainMatch = trimmed.match(DOMAIN_PATTERN);
  if (domainMatch && !trimmed.includes(' ') && !/\.exe$/i.test(trimmed)) {
    return faviconUrl(domainMatch[1]);
  }

  // Loose match on whole words only: "GTA V (Steam)", "Valorant - Riot",
  // "Code - OSS" match, but a known name buried inside a longer word
  // does not ("Knowledge" is not Edge, "Wordle" is not Word,
  // "Codecademy" is not VS Code, "Meetup" is not Meet). Consecutive
  // words may join ("grand theft auto v" -> "grandtheftautov"). The
  // earliest match wins, longest first at that position, so the app
  // named first beats a platform mentioned later ("GTA V (Steam)").
  const tokens = tokenizeAppName(trimmed);
  for (let start = 0; start < tokens.length; start += 1) {
    let joined = '';
    let best: string | null = null;
    for (let end = start; end < tokens.length; end += 1) {
      joined += tokens[end];
      if (joined.length > MAX_KNOWN_LENGTH) break;
      // Length 3 keeps OBS/VLC/GTA/CS2 working ("OBS Studio"); the
      // one shorter key, "x", only matches as the whole name above.
      if (joined.length >= 3 && KNOWN_DOMAINS[joined]) best = KNOWN_DOMAINS[joined];
    }
    if (best) return faviconUrl(best);
  }
  return null;
}

const TILE_COLORS = ['#606c38', '#c66b3d', '#4a6c86', '#7a5c8f', '#a34a5e', '#3e7a6b', '#8a6d2f', '#54607a'];

/** Stable tile color + initial for the no-logo fallback. */
export function appTile(name: string): { letter: string; color: string } {
  const clean = name.trim().replace(/^.*[\\/]/, '').replace(/\.exe$/i, '');
  const letter = (clean.match(/[\p{L}\p{N}]/u)?.[0] ?? '?').toUpperCase();
  let hash = 0;
  for (let i = 0; i < clean.length; i += 1) hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  return { letter, color: TILE_COLORS[hash % TILE_COLORS.length] };
}

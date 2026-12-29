// Which sites the recorder may run on. The extension starts with none: Chrome
// asks the writer about each site, and the recorder is registered for those
// sites only.

import { aiHost, siteOf } from './guard.js';

export const FILES = ['src/content/diff.js', 'src/content/content.js'];

// 'https://a.test' -> 'https://a.test/*', the form Chrome uses.
export const patternOf = (site) => (/^https?:\/\/[^/]+$/.test(site || '') ? `${site}/*` : null);

export async function allowed(site) {
  const pattern = patternOf(site);
  return !!pattern && chrome.permissions.contains({ origins: [pattern] });
}

export async function allowedPatterns() {
  return (await chrome.permissions.getAll()).origins || [];
}

// Allowed sites for the menu, with the AI chat sites, which it lists apart, left out.
export const writingSites = (patterns) => patterns.filter((p) => !aiHost(siteOf(p.replace(/\*$/, '')))).sort();

// Make Chrome load the recorder on exactly the allowed sites.
export async function register() {
  const matches = await allowedPatterns();
  const have = (await chrome.scripting.getRegisteredContentScripts({ ids: ['recorder'] }))[0];
  if (!matches.length) {
    if (have) await chrome.scripting.unregisterContentScripts({ ids: ['recorder'] });
    return;
  }
  const script = { id: 'recorder', matches, js: FILES, runAt: 'document_idle' };
  if (!have) await chrome.scripting.registerContentScripts([script]);
  else if ([...have.matches].sort().join() !== [...matches].sort().join()) await chrome.scripting.updateContentScripts([script]);
}

// Load the recorder into a tab that was open before its site was allowed. It
// does nothing if it is already there.
export async function inject(tabId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: FILES });
  } catch {
    // The tab closed or moved to a site that is not allowed.
  }
}

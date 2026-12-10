'use strict';

const WEB_PROTOCOLS = new Set(['https:', 'http:']);
const EXTERNAL_PROTOCOLS = new Set([...WEB_PROTOCOLS, 'mailto:']);
const REDIRECT_HOSTS = new Set(['google.com', 'www.google.com', 'google.fr', 'www.google.fr']);

function externalDestination(address) {
  if (!URL.canParse(address)) return null;
  const original = new URL(address);
  if (!EXTERNAL_PROTOCOLS.has(original.protocol)) return null;

  let destination = original;
  for (let depth = 0; depth < 4; depth++) {
    if (destination.protocol !== 'https:' || destination.port || destination.username || destination.password
        || !REDIRECT_HOSTS.has(destination.hostname) || destination.pathname !== '/url') break;
    const target = destination.searchParams.get('url') || destination.searchParams.get('q');
    if (!target || !URL.canParse(target)) break;
    const candidate = new URL(target);
    if (!WEB_PROTOCOLS.has(candidate.protocol) || candidate.username || candidate.password) break;
    destination = candidate;
  }
  return destination.href;
}

module.exports = { externalDestination };

import { BlockList, isIP, type LookupFunction } from 'node:net';
import { lookup } from 'node:dns';

// Allow internal servers, but exclude loopback, metadata and non-unicast destinations.
const excluded = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['127.0.0.0', 8], ['169.254.0.0', 16], ['224.0.0.0', 3],
  ['::', 96], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96],
] as const) excluded.addSubnet(address, prefix, address.includes(':') ? 'ipv6' : 'ipv4');

export function blocked(address: string) {
  return excluded.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');
}

// Validate the exact address the socket connects to, without resolving twice.
export const guardedLookup: LookupFunction = (hostname, options, done) => {
  lookup(hostname, { ...options, all: false }, (error, address, family) => {
    if (error || blocked(address)) return done(error ?? new Error('Invalid destination'), '', 0);
    done(null, address, family);
  });
};

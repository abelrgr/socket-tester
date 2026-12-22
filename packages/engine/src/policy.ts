import { BlockList, isIPv4, isIPv6 } from 'node:net';

const reserved = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  reserved.addSubnet(address, prefix, 'ipv4');
}
// 6to4, Teredo and other special blocks can carry a private IPv4 address inside.
reserved.addSubnet('2001::', 23, 'ipv6');
reserved.addSubnet('2001:db8::', 32, 'ipv6');
reserved.addSubnet('2002::', 16, 'ipv6');

const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

/** True only for addresses on the public internet. Anything unknown counts as private. */
export function isPublicAddress(address: string): boolean {
  if (isIPv4(address)) return !reserved.check(address, 'ipv4');
  if (isIPv6(address)) return globalV6.check(address, 'ipv6') && !reserved.check(address, 'ipv6');
  return false;
}

export function isLoopbackName(host: string): boolean {
  return host === 'localhost' || host.endsWith('.localhost') || host === '::1' || /^127\./.test(host);
}

export interface NetworkPolicy {
  /** False on a server open to the public: it must not become a door to its own network. */
  allowPrivate: boolean;
  /** Addresses that are always allowed, such as our own test servers. */
  isTrusted?: (url: URL) => boolean;
  /** Another way to the same place, for an address of our own that cannot be reached from the inside. */
  shortcut?: (url: URL) => URL | null;
  /** Inside Docker `localhost` is the container, so it can point to the host instead. */
  localhostAlias?: string;
}

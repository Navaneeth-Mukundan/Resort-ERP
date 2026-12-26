import { lookup } from 'node:dns';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';

const blocked = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) blocked.addSubnet(net, bits, 'ipv4');
// Loopback, unspecified, private, link-local and multicast; and the ranges that carry an IPv4 address inside.
for (const [net, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96], ['2002::', 16]] as const) blocked.addSubnet(net, bits, 'ipv6');

/** Whether an address is on the public internet. Everything else could be a machine behind our own firewall. */
export function isPublicAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return isPublicAddress(mapped[1]!);
  const family = isIP(address);
  if (family === 0 || /^::ffff:/i.test(address)) return false;
  return !blocked.check(address, family === 6 ? 'ipv6' : 'ipv4');
}

/** Null when the address may be called, otherwise why not. */
export function urlProblem(url: string, allowPrivate: boolean): string | null {
  const u = new URL(url);
  if (u.username || u.password) return 'Leave the user name and password out of the address';
  if (allowPrivate) return u.protocol === 'https:' || u.protocol === 'http:' ? null : 'Use an https address';
  if (u.protocol !== 'https:') return 'Use an https address';
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) ? !isPublicAddress(host) : host === 'localhost' || !host.includes('.')) return 'Use an address on the public internet';
  return null;
}

/**
 * Posts JSON to an address a user typed in. The name is resolved here and the connection goes to exactly the address
 * that was checked, so a name that changes to an internal address in between does not get through. Redirects are not
 * followed and the answer is thrown away.
 */
export function safePost(url: string, body: string, headers: Record<string, string>, { allowPrivate, timeoutMs = 10_000 }: { allowPrivate: boolean; timeoutMs?: number }): Promise<number> {
  const problem = urlProblem(url, allowPrivate);
  if (problem) return Promise.reject(new Error(problem));
  return new Promise((resolve, reject) => {
    const send = url.startsWith('https:') ? httpsRequest : httpRequest;
    const req = send(
      url,
      {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
        lookup: (host, options, done) => {
          lookup(host, { ...options, all: true }, (err, found) => {
            if (err) return done(err, '', 0);
            if (!allowPrivate && found.some((a) => !isPublicAddress(a.address))) return done(new Error('The address is not on the public internet'), '', 0);
            if (options.all) return (done as unknown as (e: null, all: typeof found) => void)(null, found);
            done(null, found[0]!.address, found[0]!.family);
          });
        },
      },
      (res) => {
        res.destroy();
        clearTimeout(timer);
        resolve(res.statusCode ?? 0);
      },
    );
    // The whole exchange, not only the silence between two packets.
    const timer = setTimeout(() => req.destroy(new Error('No answer in time')), timeoutMs);
    req.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    req.end(body);
  });
}

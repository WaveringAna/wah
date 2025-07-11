import { createHmac, timingSafeEqual } from 'crypto'
import { Database } from 'bun:sqlite'

const appDb = new Database('oauth.db');
appDb.exec(`CREATE TABLE IF NOT EXISTS app_config (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);

function getCookieSecret(): string {
    const row = appDb.prepare('SELECT value FROM app_config WHERE key = ?').get('cookie_secret') as { value: string } | undefined;
    if (row) return row.value;
    const newSecret = crypto.randomUUID().replace(/-/g, '');
    appDb.prepare('INSERT INTO app_config (key,value) VALUES (?,?)').run('cookie_secret', newSecret);
    return newSecret;
}

export const COOKIE_SECRET = getCookieSecret();
export const COOKIE_NAME = 'bsid';

const base64urlEncode = (buf: Buffer | Uint8Array) => Buffer.from(buf).toString('base64url');
const base64urlDecode = (str: string) => Buffer.from(str, 'base64url');

const sign = (msg: string) => createHmac('sha256', COOKIE_SECRET).update(msg).digest('base64url');

export const createSignedToken = (sub: string) => {
    const payload = base64urlEncode(Buffer.from(JSON.stringify({ sub })));
    const sig = sign(payload);
    return `${payload}.${sig}`;
};

export const verifySignedToken = (token: string): string | null => {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payloadB64, sig] = parts as [string, string];
    if (!sig) return null;
    const expected = sign(payloadB64);
    // constant-time compare
    if (sig.length !== expected.length) return null;
    try {
        if (!timingSafeEqual(Buffer.from(sig, 'base64url'), Buffer.from(expected, 'base64url'))) return null;
    } catch { return null; }
    try {
        const json = JSON.parse(base64urlDecode(payloadB64).toString('utf8'));
        if (typeof json.sub === 'string') return json.sub;
    } catch { /* ignore */ }
    return null;
};

export const serializeCookie = (name: string, value: string, opts: { maxAge?: number } = {}) => {
    const parts = [`${name}=${value}`];
    parts.push('HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/');
    if (opts.maxAge) parts.push(`Max-Age=${opts.maxAge}`);
    return parts.join('; ');
};

export const deleteCookie = (name: string) => `${name}=; HttpOnly; Secure; SameSite=Lax; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;

export const parseCookies = (cookieHeader?: string | null) => {
    const cookies: Record<string, string> = {};
    if (!cookieHeader) return cookies;
    for (const pair of cookieHeader.split(';')) {
        const [k, ...vals] = pair.trim().split('=');
        if (!k) continue;
        cookies[k] = decodeURIComponent(vals.join('=') || '');
    }
    return cookies;
};

export const getAuthenticatedUser = (cookieHeader?: string | null): string | null => {
    const cookies = parseCookies(cookieHeader);
    const token = cookies[COOKIE_NAME];
    return token ? verifySignedToken(token) : null;
}; 
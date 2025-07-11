import { Hono } from 'hono'
import type { NodeOAuthClient } from '@atproto/oauth-client-node'
import { OAuthSession } from '@atproto/oauth-client-node'
import { sessionStore } from '../oauth-client'
import type { Config } from '../types'
import { 
    createSignedToken, 
    deleteCookie, 
    serializeCookie, 
    parseCookies, 
    verifySignedToken,
    COOKIE_NAME 
} from '../utils/auth'

const router = new Hono()

export const createAuthRoutes = (client: NodeOAuthClient, config: Config) => {
    router.post('/api/auth/signin', async (c) => {
        try {
            const { handle } = await c.req.json<{ handle: string }>();
            const state = crypto.randomUUID();
            const url = await client.authorize(handle, { state });
            return c.json({ url });
        } catch (err) {
            console.error('Signin error', err);
            return c.json({ error: 'Authentication failed' }, 400);
        }
    });

    router.get('/api/auth/callback', async (c) => {
        try {
            const params = new URL(c.req.url).searchParams
            const result = await client.callback(params)
            if (!result?.session) {
                return c.json({ error: 'Authentication failed' }, 400)
            }
            const token = createSignedToken(result.session.sub)
            const cookie = serializeCookie(COOKIE_NAME, token, { maxAge: 60 * 60 * 24 * 7 })
            const res = c.redirect(config.domain, 302)
            res.headers.set('Set-Cookie', cookie)
            return res
        } catch (err) {
            console.error('Callback error', err)
            return c.json({ error: 'Authentication failed' }, 400)
        }
    });

    router.get('/api/auth/status', async (c) => {
        try {
            const cookies = parseCookies(c.req.header('Cookie'))
            const token = cookies[COOKIE_NAME]
            const sub = token ? verifySignedToken(token) : null
            if (!sub) return c.json({ authenticated: false })

            let oauthSession: OAuthSession | undefined;
            try {
                oauthSession = await client.restore(sub, 'auto');
            } catch (_) {
            }

            if (!oauthSession) {
                const stored = await sessionStore.get(sub)
                if (!stored) {
                    const res = c.json({ authenticated: false })
                    res.headers.set('Set-Cookie', deleteCookie(COOKIE_NAME))
                    return res
                }
                return c.json({ authenticated: true, user: { sub } })
            }

            return c.json({ authenticated: true, user: { sub, pds: oauthSession.serverMetadata.issuer } })
        } catch (err) {
            console.error('Status check error', err)
            return c.json({ authenticated: false })
        }
    });

    router.post('/api/auth/logout', async (c) => {
        try {
            const cookies = parseCookies(c.req.header('Cookie'))
            const token = cookies[COOKIE_NAME]
            const sub = token ? verifySignedToken(token) : null
            if (sub) {
                await sessionStore.del(sub)
            }
            const res = c.json({ success: true })
            res.headers.set('Set-Cookie', deleteCookie(COOKIE_NAME))
            return res
        } catch (err) {
            console.error('Logout error', err)
            return c.json({ error: 'Logout failed' }, 500)
        }
    });

    return router;
}; 
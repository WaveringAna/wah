import { Hono } from 'hono'
import type { NodeOAuthClient } from '@atproto/oauth-client-node'
import { Agent } from '@atproto/api'
import { TID } from '@atproto/common-web'
import { getAuthenticatedUser } from '../utils/auth'

const router = new Hono()

export const createPlonkRoutes = (client: NodeOAuthClient) => {
    router.get('/plonk/getPlonks', async (c) => {
        const sub = getAuthenticatedUser(c.req.header('Cookie'));
        if (!sub) return c.json({ error: 'Authentication failed' }, 400);

        const session = await client.restore(sub, 'auto');
        const agent = new Agent(session);

        const { data } = await agent.com.atproto.repo.listRecords({
            repo: sub,
            collection: 'li.plonk.paste',
        });

        return c.json(data);
    });

    router.post('/plonk/post', async (c) => {
        try {
            const sub = getAuthenticatedUser(c.req.header('Cookie'));
            if (!sub) return c.json({ error: 'Authentication failed' }, 401);

            const body = await c.req.json<{ title?: string; lang?: string; code: string }>()
            const rkey = TID.nextStr()
            const shortUrl = Math.random().toString(36).slice(2, Math.floor(Math.random() * 8) + 3)
            const record = {
                $type: 'li.plonk.paste',
                code: body.code,
                lang: body.lang || 'plaintext',
                shortUrl,
                title: body.title || '',
                createdAt: new Date().toISOString(),
            }

            const session = await client.restore(sub, 'auto')
            const agent = new Agent(session)
            await agent.com.atproto.repo.putRecord({
                repo: sub,
                collection: 'li.plonk.paste',
                rkey,
                record,
                validate: false,
            })

            return c.json({ success: true })
        } catch (err) {
            console.error('Post plonk error', err)
            return c.json({ error: 'Post failed' }, 500)
        }
    });

    return router;
}; 
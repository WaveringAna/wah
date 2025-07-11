import { Hono } from 'hono'
import type { NodeOAuthClient } from '@atproto/oauth-client-node'
import { Agent } from '@atproto/api'
import { getAuthenticatedUser } from '../utils/auth'
import { uploadToIpfs } from '../utils/ipfs'

// Shared helper for NKP and other callers
export async function createPointerRecord(
    agent: Agent,
    repoDid: string,
    buf: Uint8Array,
    mime: string,
): Promise<{ cid: string; pointerUri: string; size: number; mime: string }> {
    // Ensure host record points to ipfs://
    try {
        const hostRec = await agent.com.atproto.repo.getRecord({
            repo: repoDid,
            collection: 'com.lfs-pds.host',
            rkey: 'public',
        })
        const val = hostRec.data.value as { uri: string }
        if (val.uri !== 'ipfs://') throw new Error('non-ipfs host')
    } catch {
        await agent.com.atproto.repo.putRecord({
            repo: repoDid,
            collection: 'com.lfs-pds.host',
            rkey: 'public',
            record: { $type: 'com.lfs-pds.host', uri: 'ipfs://' },
            validate: false,
        })
    }

    // Upload to IPFS
    const cid = await uploadToIpfs(buf)

    const pointerRecord = {
        $type: 'com.lfs-pds.pointer',
        cid,
        size: buf.length,
        mime,
        updatedAt: new Date().toISOString(),
    }

    const put = await agent.com.atproto.repo.putRecord({
        repo: repoDid,
        collection: 'com.lfs-pds.pointer',
        rkey: cid,
        record: pointerRecord,
        validate: false,
    })

    if (!put.success) throw new Error('pointer write failed')

    return {
        cid,
        pointerUri: (put.data as any).uri as string,
        size: buf.length,
        mime,
    }
}

const router = new Hono()

export const createLfsRoutes = (client: NodeOAuthClient) => {
    /**
     * POST  /lfs/upload
     * Body: FormData { file: File }
     */
    router.post('/lfs/upload', async (c) => {
        const sub = getAuthenticatedUser(c.req.header('Cookie'));
        if (!sub) return c.json({ error: 'Auth required' }, 401);

        const form = await c.req.formData()
        const file = form.get('file') as File | null
        if (!file) return c.json({ error: 'Missing "file" field' }, 400)

        const arrayBuf = await file.arrayBuffer()
        const buf = new Uint8Array(arrayBuf)

        // Get authenticated session
        const session = await client.restore(sub, 'auto')
        const agent = new Agent(session)

        const { cid, pointerUri, size, mime } = await createPointerRecord(
            agent,
            sub,
            buf,
            file.type || 'application/octet-stream'
        )

        const pointer = { cid, size, mime }

        return c.json({ success: true, pointer, cid, pointerUri })
    });

    router.get('/lfs/:cid', async (c) => {
        const cidParam = c.req.param('cid')
        if (!cidParam) return c.json({ error: 'CID required' }, 400)

        const sub = getAuthenticatedUser(c.req.header('Cookie'))
        if (!sub) return c.json({ error: 'Auth required' }, 401)

        try {
            const session = await client.restore(sub, 'auto');
            const agent = new Agent(session);

            const rec = await agent.com.atproto.repo.getRecord({
                repo: sub,
                collection: 'com.lfs-pds.pointer',
                rkey: cidParam,
            });

            if (rec.success) {
                const pointer = rec.data.value as { cid: string; mime?: string };
                const { catFromIpfs } = await import('../utils/ipfs');
                try {
                    const stream = await catFromIpfs(pointer.cid);
                    return new Response(stream, {
                        headers: {
                            'Content-Type': pointer.mime || 'application/octet-stream'
                        }
                    });
                } catch (e) {
                    console.error('Helia cat error', e);
                }
            }
        } catch (err) {
            console.error('Pointer lookup failed', err)
        }

        return c.json({ error: 'Not found' }, 404)
    });

    return router;
}; 
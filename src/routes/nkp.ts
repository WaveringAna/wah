import { Hono } from 'hono'
import type { NodeOAuthClient } from '@atproto/oauth-client-node'
import { Agent } from '@atproto/api'
import { TID } from '@atproto/common-web'
import { getAuthenticatedUser } from '../utils/auth'
import { createPointerRecord } from './lfs'
import { uploadStore } from '../utils/uploadStore'
import { ipfs } from '../utils/ipfs'

const router = new Hono()

export async function completeNkpUpload(
    uploadId: string,
    agent: Agent,
    sub: string,
    buf: Uint8Array,
    mime: string,
    filename: string,
) {
    console.log(`[${uploadId}] [NKP] Completing upload...`);
    const { pointerUri } = await createPointerRecord(
        agent,
        sub,
        buf,
        mime,
        uploadId,
        filename,
    );
    console.log(`[${uploadId}] [NKP] Pointer created: ${pointerUri}`);

    // pet.nkp.file record
    const nkpRkey = TID.nextStr();
    const nkpRecord = {
        $type: 'pet.nkp.file',
        filename,
        pointerUri,
        mime: mime,
        size: buf.length,
    };

    console.log(`[${uploadId}] [NKP] Writing pet.nkp.file record...`, { rkey: nkpRkey });
    await agent.com.atproto.repo.putRecord({
        repo: sub,
        collection: 'pet.nkp.file',
        rkey: nkpRkey,
        record: nkpRecord,
        validate: false,
    });
    console.log(`[${uploadId}] [NKP] Wrote pet.nkp.file record successfully.`);
    return nkpRecord;
}

export const createNkpRoutes = (client: NodeOAuthClient) => {
    /**
     * POST /
     * Body: FormData { file: File, filename?: string }
     * - Uploads file to IPFS via existing pointer flow
     * - Creates com.lfs-pds.pointer record (rkey = cid)
     * - Stores pet.nkp.file record that references the pointerUri
     */
    router.post('/', async (c) => {
        const uploadId = crypto.randomUUID().slice(0, 8);
        try {
            const sub = getAuthenticatedUser(c.req.header('Cookie'));

            console.log(`[${uploadId}] [NKP] Incoming upload`, {
                authenticated: !!sub,
                url: c.req.url,
            })

            const form = await c.req.formData()
            const file = form.get('file') as File | null
            if (!file) return c.json({ error: 'Missing "file" field' }, 400)

            const filenameField = (form.get('filename') as string | null)?.trim() || ''

            const rand4 = () => Math.random().toString(36).slice(2, 6)

            let filename = filenameField
            if (!filename) {
                const extMatch = file.name?.match(/\.[^./]+$/)
                const ext = extMatch ? extMatch[0] : ''
                filename = `${rand4()}${ext}`
            }

            const buf = new Uint8Array(await file.arrayBuffer())
            console.log(`[${uploadId}] [NKP] Parsed form: filename="${filename}", size=${buf.length}, mime="${file.type}"`)

            // If the user is NOT authenticated, queue the upload and return an OAuth URL
            if (!sub) {
                console.log(`[${uploadId}] [NKP] User not authenticated, queueing upload.`);
                const handleField = form.get('handle') as string | null
                if (!handleField) {
                    return c.json({ error: 'Auth required. Include "handle" field to generate OAuth URL.' }, 401)
                }

                const state = crypto.randomUUID()
                // Save the pending upload so we can finish it in the OAuth callback
                uploadStore.set(state, {
                    uploadId,
                    buf,
                    filename,
                    mime: file.type || 'application/octet-stream',
                })
                console.log(`[${uploadId}] [NKP] Queued unauthenticated upload`, { state })

                const url = await client.authorize(handleField, { state })
                console.log(`[${uploadId}] [NKP] Generated authorize URL for handle "${handleField}": ${url}`)
                return c.json({ authorizeUrl: url, state })
            }

            // ---- Authenticated path ----
            console.log(`[${uploadId}] [NKP] User authenticated, processing upload.`);
            const session = await client.restore(sub, 'auto')
            const agent = new Agent(session)
            const nkpRecord = await completeNkpUpload(uploadId, agent, sub, buf, file.type || 'application/octet-stream', filename);
            return c.json({ success: true, file: nkpRecord })
            
        } catch (err) {
            console.error(`[${uploadId}] [NKP] Upload error`, err)
            return c.json({ error: 'Upload failed' }, 500)
        }
    })

    /**
     * GET /nkp/files  → list all pet.nkp.file records for current user
     */
    router.get('/nkp/files', async (c) => {
        const sub = getAuthenticatedUser(c.req.header('Cookie'));
        if (!sub) return c.json({ error: 'Auth required' }, 401);

        const session = await client.restore(sub, 'auto')
        const agent = new Agent(session)

        const { data } = await agent.com.atproto.repo.listRecords({
            repo: sub,
            collection: 'pet.nkp.file',
        })

        // Attach pinned status
        const recordsWithPin = await Promise.all(
            data.records.map(async (rec: any) => {
                const cid = rec.value.pointerUri?.split('/').pop()
                let pinned = false
                if (cid) {
                    try {
                        for await (const _ of ipfs.pin.ls({ paths: cid })) {
                            pinned = true;
                            break;
                        }
                    } catch {
                        pinned = false;
                    }
                }
                return { ...rec, pinned }
            })
        )

        return c.json({ ...data, records: recordsWithPin })
    })

    // GET /f/:filename → stream file by filename
    router.get('/f/:filename', async (c) => {
        const filenameParam = decodeURIComponent(c.req.param('filename'))
        if (!filenameParam) return c.json({ error: 'filename required' }, 400)

        const sub = getAuthenticatedUser(c.req.header('Cookie'))
        if (!sub) return c.json({ error: 'Auth required' }, 401)

        try {
            const session = await client.restore(sub, 'auto')
            const agent = new Agent(session)

            // Find NKP record by filename (scan records)
            const { data } = await agent.com.atproto.repo.listRecords({
                repo: sub,
                collection: 'pet.nkp.file',
            })

            const rec = (data.records as any[]).find(r => (r.value?.filename ?? '') === filenameParam)
            if (!rec) return c.json({ error: 'Not found' }, 404)

            const pointerUri: string | undefined = rec.value.pointerUri
            const cid = pointerUri?.split('/').pop()
            if (!cid) return c.json({ error: 'Pointer missing' }, 500)

            const { catFromIpfs } = await import('../utils/ipfs')
            const stream = await catFromIpfs(cid)

            return new Response(stream, {
                headers: {
                    'Content-Type': rec.value.mime || 'application/octet-stream',
                    'Content-Disposition': `attachment; filename="${filenameParam}"`,
                }
            })
        } catch (err) {
            console.error('[NKP] Fetch by filename failed', err)
            return c.json({ error: 'Failed' }, 500)
        }
    })

    // DELETE /nkp/file/:rkey → remove pet.nkp.file record + pointer
    router.delete('/nkp/file/:rkey', async (c) => {
        const sub = getAuthenticatedUser(c.req.header('Cookie'))
        if (!sub) return c.json({ error: 'Auth required' }, 401)

        const rkey = c.req.param('rkey')
        if (!rkey) return c.json({ error: 'rkey required' }, 400)

        try {
            const session = await client.restore(sub, 'auto')
            const agent = new Agent(session)

            // Fetch NKP record to discover pointer rkey (cid)
            let pointerRkey: string | undefined
            try {
                const rec = await agent.com.atproto.repo.getRecord({
                    repo: sub,
                    collection: 'pet.nkp.file',
                    rkey,
                })
                if (rec.success) {
                    const val = rec.data.value as { pointerUri?: string }
                    pointerRkey = val.pointerUri?.split('/').pop()
                }
            } catch (e) {
                console.error('[NKP] Fetch NKP record failed', e)
            }

            // Delete NKP file record
            await agent.com.atproto.repo.deleteRecord({
                repo: sub,
                collection: 'pet.nkp.file',
                rkey,
            })
            console.log('[NKP] Deleted NKP file record', rkey)

            // Delete pointer record if found
            if (pointerRkey) {
                try {
                    await agent.com.atproto.repo.deleteRecord({
                        repo: sub,
                        collection: 'com.lfs-pds.pointer',
                        rkey: pointerRkey,
                    })
                    console.log('[NKP] Deleted pointer record', pointerRkey)
                } catch (e) {
                    console.error('[NKP] Failed deleting pointer record', e)
                }
            }

            return c.json({ success: true })
        } catch (err) {
            console.error('[NKP] Delete error', err)
            return c.json({ error: 'Delete failed' }, 500)
        }
    })

    return router
} 
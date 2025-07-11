import { Hono } from 'hono'
import type { NodeOAuthClient } from '@atproto/oauth-client-node'
import { Agent } from '@atproto/api'
import { TID } from '@atproto/common-web'
import { getAuthenticatedUser } from '../utils/auth'
import { createPointerRecord } from './lfs'

const router = new Hono()

export const createNkpRoutes = (client: NodeOAuthClient) => {
    /**
     * POST /nkp/upload
     * Body: FormData { file: File, filename?: string }
     * - Uploads file to IPFS via existing pointer flow
     * - Creates com.lfs-pds.pointer record (rkey = cid)
     * - Stores pet.nkp.file record that references the pointerUri
     */
    router.post('/nkp/upload', async (c) => {
        try {
            const sub = getAuthenticatedUser(c.req.header('Cookie'));
            if (!sub) return c.json({ error: 'Auth required' }, 401);

            const form = await c.req.formData()
            const file = form.get('file') as File | null
            if (!file) return c.json({ error: 'Missing "file" field' }, 400)

            const filenameField = form.get('filename') as string | null
            const filename = filenameField || file.name || 'upload'

            const buf = new Uint8Array(await file.arrayBuffer())

            // Restore user session and create agent
            const session = await client.restore(sub, 'auto')
            const agent = new Agent(session)

            // Re-use pointer creation logic from lfs route util
            const { cid, pointerUri, size, mime } = await createPointerRecord(
                agent,
                sub,
                buf,
                file.type || 'application/octet-stream'
            )

            // pet.nkp.file record
            const nkpRkey = TID.nextStr()
            const nkpRecord = {
                $type: 'pet.nkp.file',
                filename,
                pointerUri,
                mime: file.type || 'application/octet-stream',
                size: buf.length,
            }

            await agent.com.atproto.repo.putRecord({
                repo: sub,
                collection: 'pet.nkp.file',
                rkey: nkpRkey,
                record: nkpRecord,
                validate: false,
            })

            return c.json({ success: true, file: nkpRecord })
        } catch (err) {
            console.error('NKP upload error', err)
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

        return c.json(data)
    })

    return router
} 
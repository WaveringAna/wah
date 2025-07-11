import { createHelia } from 'helia'
import { unixfs } from '@helia/unixfs'
// @ts-ignore - multiformats types resolution workaround
import { CID } from 'multiformats'

// Spin up a full p2p Helia node once at boot
const helia = await createHelia()
const fs = unixfs(helia)

/**
 * Add bytes to IPFS via local Helia node and return the CID string
 */
export async function uploadToIpfs(buffer: Uint8Array): Promise<string> {
    const cid = await fs.addBytes(buffer)
    return cid.toString()
}

/**
 * Retrieve a file from IPFS as a ReadableStream. Throws if not found.
 */
export async function catFromIpfs(cidStr: string): Promise<ReadableStream<Uint8Array>> {
    const cid = CID.parse(cidStr)
    const asyncIter = fs.cat(cid)[Symbol.asyncIterator]()
    // Convert AsyncIterator to ReadableStream
    return new ReadableStream({
        async pull(controller) {
            const { value, done } = await asyncIter.next()
            if (done) {
                controller.close()
            } else {
                controller.enqueue(value)
            }
        }
    })
}


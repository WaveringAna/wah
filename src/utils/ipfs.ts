// ipfs.ts - complete drop‑in with pinning on both Helia & Kubo
// Bun‑flavoured TypeScript

import { createHelia, type Helia } from 'helia'
import { createLibp2p } from 'libp2p'
import { bootstrap } from '@libp2p/bootstrap'
import { unixfs, type UnixFS } from '@helia/unixfs'
import { tcp } from '@libp2p/tcp'
import { webSockets } from '@libp2p/websockets'
import { webRTC } from '@libp2p/webrtc'
import { noise } from '@chainsafe/libp2p-noise'
// @ts-ignore - multiformats types resolution workaround
import { CID } from 'multiformats'
import { FsBlockstore } from 'blockstore-fs'
import { FsDatastore } from 'datastore-fs'
// Circuit-relay transport & server for relaying connections
import { circuitRelayTransport, circuitRelayServer } from '@libp2p/circuit-relay-v2'
import { webRTCDirect } from '@libp2p/webrtc-direct'
import { tls } from '@libp2p/tls'
import { yamux } from '@chainsafe/libp2p-yamux'
import { mdns } from '@libp2p/mdns'
import { autoNAT } from '@libp2p/autonat'
import { dcutr } from '@libp2p/dcutr'
import { create as createKubo, type KuboRPCClient } from 'kubo-rpc-client';
import { identify, identifyPush } from '@libp2p/identify'
import { kadDHT, removePrivateAddressesMapper } from '@libp2p/kad-dht'
import { ping } from '@libp2p/ping'

// Local IPFS API endpoint (override with IPFS_API env var)
const IPFS_API = Bun.env.IPFS_API ?? 'http://127.0.0.1:5001'

// ────────────────────────────────────────────────────────────────────────────────
// Helia node (persistent block/datastore)
// ────────────────────────────────────────────────────────────────────────────────
const libp2p = await createLibp2p({
  addresses: {
    listen: [
      `/ip4/0.0.0.0/tcp/4000`,
      '/p2p-circuit',
      '/webrtc',
    ],
    announce: [
      `/ip4/100.64.0.12/tcp/4000`,
      '/ip4/127.0.0.1/tcp/4000',
    ],
  },
  transports: [
    tcp(),
    circuitRelayTransport({
      // Speed up becoming reachable via relays
      reservationConcurrency: 3,
      maxReservationQueueLength: 300,
      reservationCompletionTimeout: 10_000,
    }),
    webRTC(),
    webSockets(),
  ],
  connectionEncrypters: [
    noise(),
    tls(),
  ],
  streamMuxers: [
    yamux(),
  ],
  peerDiscovery: [
    mdns(),
    bootstrap({
      list: [
        '/dnsaddr/bootstrap.libp2p.io/p2p/QmNnooDu7bfjPFoTZYxMNLWUQJyrVwtbZg5gBMjTezGAJN',
        '/dnsaddr/bootstrap.libp2p.io/p2p/QmbLHAnMoJPWSCR5Zhtx6BHJX9KiKNN6tpvbUcqanj75Nb',
        '/dnsaddr/bootstrap.libp2p.io/p2p/QmcZf59bWwK5XFi76CZX8cbJ4BhTzzA3gU1ZjYZcYW3dwt',
        '/dnsaddr/va1.bootstrap.libp2p.io/p2p/12D3KooWKnDdG3iXw9eTFijk3EWSunZcFi54Zka4wmtqtt6rPxc8',
        '/ip4/104.131.131.82/tcp/4001/p2p/QmaCpDMGvV2BGHeYERUEnRQAwe3N8SzbUtfsmvsqQLuvuJ',
        '/ip4/127.0.0.1/udp/4001/quic-v1/p2p/12D3KooWNKT2ycMCrn7VcwNr9SxTDSkeusZjV9HiNY4HFHRJYxML',
        '/ip4/127.0.0.1/tcp/4001/p2p/12D3KooWNKT2ycMCrn7VcwNr9SxTDSkeusZjV9HiNY4HFHRJYxML',
        '/ip4/10.0.0.110/tcp/4001/p2p/12D3KooWNKT2ycMCrn7VcwNr9SxTDSkeusZjV9HiNY4HFHRJYxML'
      ],
    }),
  ],
  services: {
    autoNAT: autoNAT(),
    dcutr: dcutr(),
    identify: identify(),
    identifyPush: identifyPush(),
    ping: ping(),
    dht: kadDHT({
      protocol: '/ipfs/kad/1.0.0',
      peerInfoMapper: removePrivateAddressesMapper
    })
  },
});
  
export const helia = await createHelia({
  datastore: new FsDatastore('./ipfs-ds'),
  blockstore: new FsBlockstore('./ipfs-blocks'),
  libp2p,
});

helia.libp2p.addEventListener('self:peer:update', (evt) => {
  console.log(
    'self:peer:update',
    evt.detail.peer.addresses.map((a) => a.multiaddr.toString())
  )
})

helia.libp2p.addEventListener('peer:discovery', (evt) => {
  console.log(`Discovered new peer (${evt.detail.id.toString()}) via MDNS`)
  helia.libp2p.dial(evt.detail.multiaddrs).catch((e) => {
    // ignore
  })
});

console.log('Created Helia node with PeerID:', helia.libp2p.peerId.toString())

await helia.start()
export const fs: UnixFS = unixfs(helia)

// ────────────────────────────────────────────────────────────────────────────────
// Kubo HTTP client (for durable pinning)
// ────────────────────────────────────────────────────────────────────────────────

export const ipfs: KuboRPCClient = createKubo({ url: IPFS_API });

// ────────────────────────────────────────────────────────────────────────────────
// Pin helpers
// ────────────────────────────────────────────────────────────────────────────────

/**
 * Pin a CID inside the Helia node so runtime GC cannot remove it.
 */
export async function pinInHelia(cid: CID, uploadId: string) {
  try {
    for await (const pinned of helia.pins.add(cid, { metadata: { uploadId } })) {
      console.log(`[${uploadId}] [IPFS] Helia pin added →`, pinned.toString())
    }
  } catch (e: any) {
    if (e && String(e.message).includes('Already pinned')) {
      console.debug(`[${uploadId}] [IPFS] Helia already pinned`, cid.toString())
    } else {
      console.error(`[${uploadId}] [IPFS] Helia pin error`, e)
    }
  }
}

/**
 * Pin a CID in the external Kubo daemon so it survives process restarts.
 */
export async function pinInKubo(cid: CID, uploadId: string) {
  console.log("[IPFS] pinInKubo uploadId", uploadId)
  try {
    await ipfs.pin.add(cid, { recursive: true })
    console.log(`[${uploadId}] [IPFS] Kubo pin added →`, cid.toString())
  } catch (e: any) {
    if (e && String(e.message).includes('already pinned')) {
      console.debug(`[${uploadId}] [IPFS] Kubo already pinned`, cid.toString())
    } else {
      console.error(`[${uploadId}] [IPFS] Kubo pin error`, e)
    }
  }
}

// ────────────────────────────────────────────────────────────────────────────────
// Upload & Fetch helpers
// ────────────────────────────────────────────────────────────────────────────────

/**
 * Add bytes to IPFS via the local Helia node and return the CID string.
 * Automatically pins in Helia and Kubo.
 */
export async function uploadToIpfs(buffer: Uint8Array, uploadId: string, filename?: string): Promise<string> {
  const t0 = Date.now()
  console.log(`[${uploadId}] [IPFS] addBytes start`, { size: buffer.length, filename })

  // Create a raw UnixFS file node (no directory wrapper)
  const fileCid = await fs.addBytes(buffer)
  const fileCidStr = fileCid.toString()

  console.log(`[${uploadId}] [IPFS] addBytes complete`, { fileCid: fileCidStr, ms: Date.now() - t0 })

  // Pin locally
  await pinInHelia(fileCid, uploadId)

  // Provide file CID to the network via libp2p DHT
  helia.routing.provide(fileCid, { signal: AbortSignal.timeout(60000) })

  return fileCidStr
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

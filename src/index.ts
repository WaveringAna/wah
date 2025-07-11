import { Hono } from 'hono'
import { getOAuthClient } from './oauth-client'
import type { Config } from './types'
import { createStaticRoutes, createAuthRoutes, createLfsRoutes, createNkpRoutes } from './routes'

const config: Config = {
    // Prefer environment variables, fallback to defaults for local development
    domain: (Bun.env.DOMAIN ?? 'https://dev.nekomimi.pet') as `https://${string}`,
    clientName: Bun.env.CLIENT_NAME ?? 'PDS-View'
};

const app = new Hono()
const client = await getOAuthClient(config);

// Register route modules
app.route('/', createStaticRoutes(config))
app.route('/', createAuthRoutes(client, config))
app.route('/', createLfsRoutes(client))
app.route('/', createNkpRoutes(client))

export default {
    port: 80,
    fetch: app.fetch
};

import { Hono } from 'hono'
import pug from 'pug'
import { join } from 'path'
import { createClientMetadata, getCurrentKeys } from '../oauth-client'
import type { Config } from '../types'

const router = new Hono()

const templatePath = join(process.cwd(), 'views', 'index.pug')
const template = pug.compileFile(templatePath)

export const createStaticRoutes = (config: Config) => {
    router.get('/', (c) => {
        const html = template({
            title: 'OAuth Backend',
            domain: config.domain,
            clientName: config.clientName
        });
        return c.html(html);
    });

    router.get('/client-metadata.json', (c) => {
        return c.json(createClientMetadata(config));
    });

    router.get('/jwks.json', (c) => {
        const keys = getCurrentKeys();
        if (!keys.length) {
            return c.json({ keys: [] });
        }
        return c.json({
            keys: keys.map(k => {
                const jwk = (k as any).publicJwk ?? k;
                const { d: _d, k: _k, ...pub } = jwk;
                return pub;
            }),
        });
    });

    return router;
}; 